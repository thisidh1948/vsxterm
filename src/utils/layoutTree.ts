import type {
    LayoutDivider,
    PaneLeaf,
    PaneNode,
    PaneRect,
    SplitDirection,
} from "../types/layout";

export const MIN_RATIO = 0.15;
export const MAX_RATIO = 0.85;

export function collectLeaves(node: PaneNode, out: PaneLeaf[] = []): PaneLeaf[] {
    if (node.type === "leaf") {
        out.push(node);
    } else {
        collectLeaves(node.first, out);
        collectLeaves(node.second, out);
    }
    return out;
}

export function splitPane(
    root: PaneNode,
    targetPaneId: string,
    direction: SplitDirection,
    newLeaf: PaneLeaf,
    splitId: string
): PaneNode {
    if (root.type === "leaf") {
        if (root.paneId !== targetPaneId) return root;
        return {
            type: "split",
            id: splitId,
            direction,
            ratio: 0.5,
            first: root,
            second: newLeaf,
        };
    }
    const nextFirst = splitPane(root.first, targetPaneId, direction, newLeaf, splitId);
    const nextSecond = splitPane(root.second, targetPaneId, direction, newLeaf, splitId);
    if (nextFirst === root.first && nextSecond === root.second) return root;
    return { ...root, first: nextFirst, second: nextSecond };
}

/** Returns null when closing the sole remaining leaf (caller should close the tab). */
export function closePane(root: PaneNode, targetPaneId: string): PaneNode | null {
    if (root.type === "leaf") {
        return root.paneId === targetPaneId ? null : root;
    }

    const nextFirst = closePane(root.first, targetPaneId);
    if (nextFirst === null) return root.second;
    if (nextFirst !== root.first) return { ...root, first: nextFirst };

    const nextSecond = closePane(root.second, targetPaneId);
    if (nextSecond === null) return root.first;
    if (nextSecond !== root.second) return { ...root, second: nextSecond };

    return root;
}

export function updateSplitRatio(root: PaneNode, splitId: string, ratio: number): PaneNode {
    if (root.type === "leaf") return root;
    if (root.id === splitId) {
        const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
        return { ...root, ratio: clamped };
    }
    const nextFirst = updateSplitRatio(root.first, splitId, ratio);
    const nextSecond = updateSplitRatio(root.second, splitId, ratio);
    if (nextFirst === root.first && nextSecond === root.second) return root;
    return { ...root, first: nextFirst, second: nextSecond };
}

export function computeLayout(
    node: PaneNode,
    rect: PaneRect = { x: 0, y: 0, w: 100, h: 100 },
    panes: { leaf: PaneLeaf; rect: PaneRect }[] = [],
    dividers: LayoutDivider[] = []
) {
    if (node.type === "leaf") {
        panes.push({ leaf: node, rect });
        return { panes, dividers };
    }

    if (node.direction === "row") {
        const firstW = rect.w * node.ratio;
        const splitX = rect.x + firstW;
        dividers.push({
            id: node.id,
            direction: "row",
            x: splitX,
            y: rect.y,
            w: 0,
            h: rect.h,
            containerStart: rect.x,
            containerSize: rect.w,
        });
        computeLayout(node.first, { x: rect.x, y: rect.y, w: firstW, h: rect.h }, panes, dividers);
        computeLayout(
            node.second,
            { x: splitX, y: rect.y, w: rect.w - firstW, h: rect.h },
            panes,
            dividers
        );
    } else {
        const firstH = rect.h * node.ratio;
        const splitY = rect.y + firstH;
        dividers.push({
            id: node.id,
            direction: "column",
            x: rect.x,
            y: splitY,
            w: rect.w,
            h: 0,
            containerStart: rect.y,
            containerSize: rect.h,
        });
        computeLayout(node.first, { x: rect.x, y: rect.y, w: rect.w, h: firstH }, panes, dividers);
        computeLayout(
            node.second,
            { x: rect.x, y: splitY, w: rect.w, h: rect.h - firstH },
            panes,
            dividers
        );
    }

    return { panes, dividers };
}

export function findAdjacentPane(
    panes: { leaf: PaneLeaf; rect: PaneRect }[],
    activePaneId: string,
    dir: "left" | "right" | "up" | "down"
): string | null {
    const current = panes.find((p) => p.leaf.paneId === activePaneId);
    if (!current) return null;
    const a = current.rect;
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const EPS = 0.2;

    const candidates = panes.filter(({ leaf, rect: b }) => {
        if (leaf.paneId === activePaneId) return false;
        if (dir === "right") return b.x >= a.x + a.w - EPS;
        if (dir === "left") return b.x + b.w <= a.x + EPS;
        if (dir === "down") return b.y >= a.y + a.h - EPS;
        return b.y + b.h <= a.y + EPS;
    });

    if (candidates.length === 0) return null;

    candidates.sort((p1, p2) => {
        const score = (b: PaneRect) => {
            const bcx = b.x + b.w / 2;
            const bcy = b.y + b.h / 2;
            const overlaps =
                dir === "left" || dir === "right"
                    ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0
                    : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0;
            const primaryDist =
                dir === "right"
                    ? b.x - (a.x + a.w)
                    : dir === "left"
                        ? a.x - (b.x + b.w)
                        : dir === "down"
                            ? b.y - (a.y + a.h)
                            : a.y - (b.y + b.h);
            const secondaryDist =
                dir === "left" || dir === "right" ? Math.abs(bcy - acy) : Math.abs(bcx - acx);
            return (overlaps ? 0 : 1000) + Math.max(0, primaryDist) * 10 + secondaryDist;
        };
        return score(p1.rect) - score(p2.rect);
    });

    return candidates[0].leaf.paneId;
}