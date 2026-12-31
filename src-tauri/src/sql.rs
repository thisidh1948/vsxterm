use std::collections::HashMap;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;

use mongodb::bson::{Bson, Document};
use mongodb::{Client as MongoClient, options::FindOptions};
use serde::Serialize;
use sqlx::any::{AnyPoolOptions, AnyRow};
use sqlx::{Column, Row};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct SqlSessionMap {
    pub backends: Arc<Mutex<HashMap<String, SqlBackend>>>,
    pub cancelled: Arc<Mutex<HashSet<String>>>,
}

pub enum SqlBackend {
    Sql(sqlx::AnyPool),
    Oracle(oracledb::Pool),
    Mongo {
        client: MongoClient,
        default_database: String,
    },
}


#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlQueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub affected_rows: u64,
    pub elapsed_ms: u128,
}

fn encode_url_component(value: &str) -> String {
    value
        .chars()
        .map(|ch| match ch {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '-' | '_' | '.' | '~' => ch.to_string(),
            _ => format!("%{:02X}", ch as u32),
        })
        .collect()
}


fn oracle_native_connect_string(
    jdbc_url: Option<&str>,
    hostname: Option<&str>,
    port: Option<u16>,
    database_name: Option<&str>,
) -> String {
    if let Some(jdbc) = jdbc_url.map(str::trim).filter(|value| !value.is_empty()) {
        let normalized = jdbc
            .chars()
            .filter(|ch| !ch.is_whitespace())
            .collect::<String>();
        if normalized.starts_with("tcps://") || normalized.starts_with("tcp://") {
            return normalized;
        }

        let thin = normalized
            .strip_prefix("jdbc:oracle:thin:@")
            .or_else(|| normalized.strip_prefix("jdbc:oracle:thin:"));
        if let Some(thin) = thin {
            let address = thin.trim_start_matches("//");
            if let Some((host, rest)) = address.split_once(':') {
                if let Some((port_text, service)) = rest.split_once('/') {
                    if port_text.parse::<u16>().is_ok() && !service.is_empty() {
                        return format!("tcp://{host}:{port_text}/{service}");
                    }
                }
            }
        }

        if normalized.starts_with("jdbc:oracle:")
            && let Some(descriptor) = normalized.strip_prefix("jdbc:oracle:")
        {
            return descriptor.to_string();
        }
    }
    let host = hostname.unwrap_or("localhost");
    let port = port.unwrap_or(1521);
    let service = database_name.unwrap_or("XEPDB1");
    format!("tcp://{host}:{port}/{service}")
}


fn build_sql_url(
    database_type: &str,
    jdbc_url: Option<&str>,
    username: &str,
    password: Option<&str>,
    hostname: Option<&str>,
    port: Option<u16>,
    database_name: Option<&str>,
) -> Result<String, String> {
    let jdbc = jdbc_url.unwrap_or_default().trim();
    if database_type == "postgresql" {
        if jdbc.starts_with("jdbc:postgresql://") {
            let rest = jdbc.trim_start_matches("jdbc:");
            let rest = rest.trim_start_matches("postgresql://");
            let credentials = if username.is_empty() {
                String::new()
            } else {
                format!(
                    "{}:{}@",
                    encode_url_component(username),
                    encode_url_component(password.unwrap_or_default())
                )
            };
            return Ok(format!("postgres://{credentials}{rest}"));
        }
        let host = hostname.unwrap_or_default();
        let db = database_name.unwrap_or_default();
        let user = encode_url_component(username);
        let pass = encode_url_component(password.unwrap_or_default());
        let port = port.unwrap_or(5432);
        return Ok(format!("postgres://{user}:{pass}@{host}:{port}/{db}"));
    }
    if database_type == "mysql" {
        if jdbc.starts_with("jdbc:mysql://") {
            let rest = jdbc.trim_start_matches("jdbc:mysql://");
            let credentials = if username.is_empty() {
                String::new()
            } else {
                format!(
                    "{}:{}@",
                    encode_url_component(username),
                    encode_url_component(password.unwrap_or_default())
                )
            };
            return Ok(format!("mysql://{credentials}{rest}"));
        }
        let host = hostname.unwrap_or_default();
        let db = database_name.unwrap_or_default();
        let user = encode_url_component(username);
        let pass = encode_url_component(password.unwrap_or_default());
        let port = port.unwrap_or(3306);
        return Ok(format!("mysql://{user}:{pass}@{host}:{port}/{db}"));
    }
    Err("The selected database type is not supported by the SQL driver".into())
}

fn row_value(row: &AnyRow, index: usize) -> serde_json::Value {
    if let Ok(value) = row.try_get::<String, _>(index) {
        return serde_json::Value::String(value);
    }
    if let Ok(value) = row.try_get::<i64, _>(index) {
        return serde_json::json!(value);
    }
    if let Ok(value) = row.try_get::<f64, _>(index) {
        return serde_json::json!(value);
    }
    if let Ok(value) = row.try_get::<bool, _>(index) {
        return serde_json::json!(value);
    }
    serde_json::Value::Null
}

fn oracle_row_value(row: &oracledb::Row, index: usize) -> Result<serde_json::Value, String> {
    if let Ok(value) = row.get::<Option<oracledb::OracleNumber>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::Value::String(value.to_string()));
        }
        return Ok(serde_json::Value::Null);
    }
    if let Ok(value) = row.get::<Option<i64>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::json!(value));
        }
        return Ok(serde_json::Value::Null);
    }
    if let Ok(value) = row.get::<Option<f64>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::json!(value));
        }
        return Ok(serde_json::Value::Null);
    }
    if let Ok(value) = row.get::<Option<bool>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::json!(value));
        }
        return Ok(serde_json::Value::Null);
    }
    if let Ok(value) = row.get::<Option<oracledb::OracleTimestamp>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::Value::String(value.to_string()));
        }
        return Ok(serde_json::Value::Null);
    }
    if let Ok(value) = row.get::<Option<Vec<u8>>>(index) {
        if let Some(value) = value {
            return Ok(serde_json::json!(value));
        }
        return Ok(serde_json::Value::Null);
    }
    match row.get::<Option<String>>(index) {
        Ok(Some(value)) => Ok(serde_json::Value::String(value)),
        Ok(None) => Ok(serde_json::Value::Null),
        Err(error) => Err(format!("Failed to decode Oracle column: {error}")),
    }
}

#[tauri::command]
pub async fn sql_connect(
    session_id: String,
    database_type: String,
    username: String,
    password: Option<String>,
    jdbc_url: Option<String>,
    hostname: Option<String>,
    port: Option<u16>,
    database_name: Option<String>,
    sessions: tauri::State<'_, SqlSessionMap>,
) -> Result<(), String> {
    if database_type == "mongodb" {
        let uri = jdbc_url
            .as_deref()
            .unwrap_or_default()
            .trim()
            .strip_prefix("mongodb://")
            .map(|rest| format!("mongodb://{rest}"))
            .unwrap_or_else(|| {
                let host = hostname.as_deref().unwrap_or("localhost");
                let port = port.unwrap_or(27017);
                let credentials = if username.is_empty() {
                    String::new()
                } else {
                    format!(
                        "{}:{}@",
                        encode_url_component(&username),
                        encode_url_component(password.as_deref().unwrap_or_default())
                    )
                };
                format!("mongodb://{credentials}{host}:{port}")
            });
        let client = MongoClient::with_uri_str(uri)
            .await
            .map_err(|e| format!("MongoDB connection failed: {e}"))?;
        sessions
            .backends
            .lock()
            .await
            .insert(session_id, SqlBackend::Mongo {
                client,
                default_database: database_name.unwrap_or_else(|| "test".to_string()),
            });
        return Ok(());
    }

    if database_type == "oracle" {
        let connect_string = oracle_native_connect_string(
            jdbc_url.as_deref(),
            hostname.as_deref(),
            port,
            database_name.as_deref(),
        );
        let config = oracledb::Config::default()
            .set_credentials(&username, password.as_deref().unwrap_or_default())
            .set_connect_string(&connect_string)
            .map_err(|e| {
                format!(
                    "Invalid Oracle connection configuration\nStage: parsing JDBC/native connection string\nConnect string: {connect_string}\nUser: {username}\nDriver error: {e}"
                )
            })?
            .set_transport_connect_timeout(Some(std::time::Duration::from_secs(15)));
        let pool_config = oracledb::PoolConfig::from_connection_config(config)
            .set_min_connections(1)
            .set_max_connections(4)
            .set_connection_increment(1)
            .set_ping_interval(Some(std::time::Duration::from_secs(30)));
        let pool = oracledb::create_pool(pool_config)
            .map_err(|e| {
                format!(
                    "Oracle connection failed\nStage: creating connection pool\nConnect string: {connect_string}\nUser: {username}\nDriver error: {e}"
                )
            })?;
        let connection = pool
            .acquire()
            .map_err(|e| {
                format!(
                    "Oracle connection failed\nStage: acquiring/test connection\nConnect string: {connect_string}\nUser: {username}\nDriver error: {e}"
                )
            })?;
        connection
            .query_row("select user from dual", &[])
            .map_err(|e| {
                format!(
                    "Oracle connection test failed\nStage: testing connected session\nConnect string: {connect_string}\nUser: {username}\nSQL: select user from dual\nDriver error: {e}"
                )
            })?;
        sessions
            .backends
            .lock()
            .await
            .insert(session_id, SqlBackend::Oracle(pool));
        return Ok(());
    }

    let url = build_sql_url(
        &database_type,
        jdbc_url.as_deref(),
        &username,
        password.as_deref(),
        hostname.as_deref(),
        port,
        database_name.as_deref(),
    )?;
    sqlx::any::install_default_drivers();
    let pool = AnyPoolOptions::new()
        .max_connections(4)
        .min_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&url)
        .await
        .map_err(|e| format!("Database connection failed: {e}"))?;
    sessions
        .backends
        .lock()
        .await
        .insert(session_id, SqlBackend::Sql(pool));
    Ok(())
}

#[tauri::command]
pub async fn sql_query(
    session_id: String,
    query: String,
    sessions: tauri::State<'_, SqlSessionMap>,
) -> Result<SqlQueryResult, String> {
    let started = Instant::now();
    let cancelled = sessions.cancelled.clone();
    cancelled.lock().await.remove(&session_id);
    let backend_sessions = sessions.backends.lock().await;
    let backend = backend_sessions
        .get(&session_id)
        .ok_or_else(|| "SQL session is not connected".to_string())?;

    match backend {
        SqlBackend::Sql(pool) => {
            let cancelled_for_query = cancelled.clone();
            let session_id_for_query = session_id.clone();
            let fetch = sqlx::query(&query).fetch_all(pool);
            tokio::pin!(fetch);
            let rows = loop {
                tokio::select! {
                    result = &mut fetch => {
                        break result.map_err(|e| format!("Query failed: {e}"))?;
                    }
                    _ = tokio::time::sleep(std::time::Duration::from_millis(50)) => {
                        if cancelled_for_query.lock().await.contains(&session_id_for_query) {
                            return Err("Query stopped by user".into());
                        }
                    }
                }
            };
            let columns = rows
                .first()
                .map(|row| row.columns().iter().map(|c| c.name().to_string()).collect())
                .unwrap_or_else(|| Vec::new());
            let mut output = Vec::with_capacity(rows.len());
            for row in &rows {
                output.push((0..columns.len()).map(|i| row_value(row, i)).collect());
            }
            Ok(SqlQueryResult {
                columns,
                rows: output,
                affected_rows: rows.len() as u64,
                elapsed_ms: started.elapsed().as_millis(),
            })
        }
        SqlBackend::Oracle(pool) => {
            let connection = pool
                .acquire()
                .map_err(|e| format!("Oracle connection unavailable: {e}"))?;
            let trimmed = query.trim();
            let lower = trimmed.to_ascii_lowercase();
            let is_query = lower.starts_with("select ")
                || lower.starts_with("with ")
                || lower.starts_with("show ")
                || lower.starts_with("describe ")
                || lower.starts_with("explain ");
            if is_query {
                let mut cursor = connection
                    .query(trimmed, &[])
                    .map_err(|e| format!("Oracle query failed: {e}"))?;
                let columns = cursor
                    .columns()
                    .iter()
                    .map(|column| column.name().to_string())
                    .collect::<Vec<_>>();
                let mut output = Vec::new();
                for row in cursor.by_ref() {
                    let row = row.map_err(|e| format!("Oracle result failed: {e}"))?;
                    let mut values = Vec::with_capacity(columns.len());
                    for index in 0..columns.len() {
                        values.push(oracle_row_value(&row, index)?);
                    }
                    output.push(values);
                }
                Ok(SqlQueryResult {
                    columns,
                    rows: output,
                    affected_rows: 0,
                    elapsed_ms: started.elapsed().as_millis(),
                })
            } else {
                let result = connection
                    .execute(trimmed, &[])
                    .map_err(|e| format!("Oracle statement failed: {e}"))?;
                connection
                    .commit()
                    .map_err(|e| format!("Oracle commit failed: {e}"))?;
                Ok(SqlQueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    affected_rows: result.rows_affected(),
                    elapsed_ms: started.elapsed().as_millis(),
                })
            }
        }
        SqlBackend::Mongo {
            client,
            default_database,
        } => {
            let spec: serde_json::Value =
                serde_json::from_str(&query).map_err(|e| format!("MongoDB query must be JSON: {e}"))?;
            let collection_name = spec
                .get("collection")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "MongoDB JSON requires a collection name".to_string())?;
            let database_name = spec
                .get("database")
                .and_then(|v| v.as_str())
                .unwrap_or(default_database);
            let limit = spec.get("limit").and_then(|v| v.as_u64()).unwrap_or(100).min(1000) as i64;
            let filter_value = spec.get("filter").cloned().unwrap_or(serde_json::json!({}));
            let filter_bson =
                Bson::try_from(filter_value).map_err(|e| format!("Invalid MongoDB filter: {e}"))?;
            let filter = match filter_bson {
                Bson::Document(document) => document,
                _ => Document::new(),
            };
            let options = FindOptions::builder().limit(limit).build();
            let mut cursor = client
                .database(database_name)
                .collection::<Document>(collection_name)
                .find(filter)
                .with_options(options)
                .await
                .map_err(|e| format!("MongoDB query failed: {e}"))?;
            use futures::StreamExt;
            let mut columns: Vec<String> = Vec::new();
            let mut output = Vec::new();
            loop {
                let next = tokio::select! {
                    next = cursor.next() => next,
                    _ = tokio::time::sleep(std::time::Duration::from_millis(50)) => {
                        if cancelled.lock().await.contains(&session_id) {
                            return Err("Query stopped by user".into());
                        }
                        continue;
                    }
                };
                let Some(next) = next else { break };
                let document = next.map_err(|e| format!("MongoDB result failed: {e}"))?;
                let mut row = Vec::new();
                for (key, _value) in &document {
                    if !columns.contains(key) {
                        columns.push(key.clone());
                    }
                }
                for key in &columns {
                    row.push(
                        document
                            .get(key)
                            .map(|v| serde_json::to_value(v).unwrap_or(serde_json::Value::Null))
                            .unwrap_or(serde_json::Value::Null),
                    );
                }
                output.push(row);
            }
            Ok(SqlQueryResult {
                columns,
                rows: output,
                affected_rows: 0,
                elapsed_ms: started.elapsed().as_millis(),
            })
        }
    }
}

#[tauri::command]
pub async fn sql_disconnect(
    session_id: String,
    sessions: tauri::State<'_, SqlSessionMap>,
) -> Result<(), String> {
    sessions.cancelled.lock().await.remove(&session_id);
    sessions.backends.lock().await.remove(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn sql_cancel(
    session_id: String,
    sessions: tauri::State<'_, SqlSessionMap>,
) -> Result<(), String> {
    sessions.cancelled.lock().await.insert(session_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::oracle_native_connect_string;

    #[test]
    fn parses_oracle_thin_jdbc_url() {
        let result = oracle_native_connect_string(
            Some("jdbc:oracle:thin://arcdup0032.onprem.cloud.test.group:1522/NWD32PC81731.onprem.cloud.test.group"),
            None,
            None,
            None,
        );
        assert_eq!(
            result,
            "tcp://arcdup0032.onprem.cloud.test.group:1522/NWD32PC81731.onprem.cloud.test.group"
        );
    }

    #[test]
    fn removes_whitespace_from_tcp_url() {
        let result = oracle_native_connect_string(
            Some("tcps://arcdup0032.onprem.cloud.test.group: 1522/NWD32PC81731.onprem.cloud.test.group"),
            None,
            None,
            None,
        );
        assert_eq!(
            result,
            "tcps://arcdup0032.onprem.cloud.test.group:1522/NWD32PC81731.onprem.cloud.test.group"
        );
    }
}
