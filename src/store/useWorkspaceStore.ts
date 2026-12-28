import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type {
    PaneLeaf,
    SessionConnectConfig,
    SplitDirection,
    WorkspaceTab,
} from "../types/layout";
import { closePane, collectLeaves, splitPane, updateSplitRatio } from "../utils/layoutTree";

const makeLeaf = (config: SessionConnectConfig): PaneLeaf => ({
    type: "leaf",
    paneId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    config,
});

interface WorkspaceState {
    tabs: WorkspaceTab[];
    activeTabId: string | null;
    openTab: (config: SessionConnectConfig) => void;
    setActiveTab: (tabId: string) => void;
    setActivePane: (tabId: string, paneId: string) => void;
    splitActivePane: (
        tabId: string,
        direction: SplitDirection,
        config?: SessionConnectConfig
    ) => void;
    closePaneInTab: (tabId: string, paneId: string) => void;
    resizeSplit: (tabId: string, splitId: string, ratio: number) => void;
    toggleZoom: (tabId: string, paneId: string) => void;
    toggleBroadcast: (tabId: string) => void;
    closeTab: (tabId: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
    tabs: [],
    activeTabId: null,

    openTab: (config) => {
        const leaf = makeLeaf(config);
        const tab: WorkspaceTab = {
            id: crypto.randomUUID(),
            title: config.name || `${config.username}@${config.host}`,
            root: leaf,
            activePaneId: leaf.paneId,
            zoomedPaneId: null,
            broadcastEnabled: false,
        };
        set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
    },

    setActiveTab: (tabId) => set({ activeTabId: tabId }),

    setActivePane: (tabId, paneId) =>
        set((s) => ({
            tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, activePaneId: paneId } : t)),
        })),

    splitActivePane: (tabId, direction, customConfig) =>
        set((s) => ({
            tabs: s.tabs.map((t) => {
                if (t.id !== tabId) return t;
                const target = collectLeaves(t.root).find((l) => l.paneId === t.activePaneId);
                if (!target) return t;
                const newLeaf = makeLeaf(customConfig ?? target.config);
                return {
                    ...t,
                    root: splitPane(t.root, target.paneId, direction, newLeaf, crypto.randomUUID()),
                    activePaneId: newLeaf.paneId,
                    zoomedPaneId: null,
                };
            }),
        })),

    closePaneInTab: (tabId, paneId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        const leaf = collectLeaves(tab.root).find((l) => l.paneId === paneId);
        if (leaf) {
            invoke(
                leaf.config.kind === "sql" ? "sql_disconnect" : "ssh_disconnect",
                { sessionId: leaf.sessionId }
            ).catch(() => { });
        }
        const nextRoot = closePane(tab.root, paneId);
        if (!nextRoot) {
            get().closeTab(tabId);
            return;
        }
        const remaining = collectLeaves(nextRoot);
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId
                    ? {
                        ...t,
                        root: nextRoot,
                        activePaneId:
                            t.activePaneId === paneId ? remaining[0].paneId : t.activePaneId,
                        zoomedPaneId: t.zoomedPaneId === paneId ? null : t.zoomedPaneId,
                    }
                    : t
            ),
        }));
    },

    resizeSplit: (tabId, splitId, ratio) =>
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId ? { ...t, root: updateSplitRatio(t.root, splitId, ratio) } : t
            ),
        })),

    toggleZoom: (tabId, paneId) =>
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId
                    ? { ...t, zoomedPaneId: t.zoomedPaneId === paneId ? null : paneId }
                    : t
            ),
        })),

    toggleBroadcast: (tabId) =>
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId ? { ...t, broadcastEnabled: !t.broadcastEnabled } : t
            ),
        })),

    closeTab: (tabId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab) {
            for (const leaf of collectLeaves(tab.root)) {
                invoke(
                    leaf.config.kind === "sql" ? "sql_disconnect" : "ssh_disconnect",
                    { sessionId: leaf.sessionId }
                ).catch(() => { });
            }
        }
        set((s) => {
            const tabs = s.tabs.filter((t) => t.id !== tabId);
            const activeTabId =
                s.activeTabId === tabId ? (tabs[tabs.length - 1]?.id ?? null) : s.activeTabId;
            return { tabs, activeTabId };
        });
    },
}));