import { useSyncExternalStore } from "react";

/**
 * 主题调色板与模式切换。
 *
 * 设计：`colors` 是一个读取"当前配色"的代理，模块级样式块改成
 * `themedStyles((colors) => StyleSheet.create({...}))` 后按配色分别缓存。
 * 这样切换模式不需要重启，也不用把几百处 `colors.x` 逐个改成 hook。
 *
 * 重要：样式代理只保证"重新渲染时拿到新颜色"。页面根组件必须调用
 * `useResolvedScheme()` 订阅明暗，否则切换模式后页面停在旧配色上——
 * 输入框会保留旧的文字颜色（深色下是黑的、浅色下是白的）。
 */

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedScheme = "light" | "dark";

export interface ThemePalette {
  /** 页面底色（iOS 分组列表的浅灰 / 深色炭黑）。 */
  background: string;
  /** 卡片、导航栏、底部弹层的底色。 */
  surface: string;
  /** 输入框、气泡、代码块的填充色。 */
  surfaceMuted: string;
  text: string;
  textMuted: string;
  /** 细分隔线。 */
  border: string;
  primary: string;
  primaryPressed: string;
  accent: string;
  danger: string;
  overlay: string;
  /** 选中态/强调块底色。 */
  primarySoft: string;
  /** 比 primarySoft 更深一档的强调底色。 */
  primarySoftStrong: string;
  /** 失败卡片的底色与描边。 */
  dangerSoft: string;
  dangerBorder: string;
  /** 主色背景上的文字/图标。 */
  onPrimary: string;
  /** 阴影色。 */
  shadow: string;
}

export const lightColors: ThemePalette = {
  background: "#F2F2F7",
  surface: "#FFFFFF",
  surfaceMuted: "#E9E9EF",
  text: "#1C1C1E",
  textMuted: "#6C6C72",
  border: "#E3E3E8",
  primary: "#176B57",
  primaryPressed: "#0F5444",
  accent: "#D9563A",
  danger: "#D71920",
  overlay: "rgba(20, 20, 30, 0.42)",
  primarySoft: "#E2F1EC",
  primarySoftStrong: "#D1EAE2",
  dangerSoft: "#FDECEA",
  dangerBorder: "#F3B9B4",
  onPrimary: "#FFFFFF",
  shadow: "#000000",
};

export const darkColors: ThemePalette = {
  background: "#0F1110",
  surface: "#1B1E1D",
  surfaceMuted: "#2A2E2C",
  text: "#F2F4F2",
  textMuted: "#9AA09C",
  border: "#343936",
  primary: "#63CDA8",
  primaryPressed: "#86DEC0",
  accent: "#F08A5B",
  danger: "#FF6F62",
  overlay: "rgba(0, 0, 0, 0.66)",
  primarySoft: "#1B3129",
  primarySoftStrong: "#234036",
  dangerSoft: "#3A1F1C",
  dangerBorder: "#7A3A33",
  onPrimary: "#08201A",
  shadow: "#000000",
};

let mode: ThemeMode = "light";
let systemScheme: ResolvedScheme = "light";
const listeners = new Set<() => void>();

export function getThemeMode(): ThemeMode {
  return mode;
}

export function setThemeMode(next: ThemeMode): void {
  if (mode === next) return;
  mode = next;
  notify();
}

export function getSystemScheme(): ResolvedScheme {
  return systemScheme;
}

export function setSystemScheme(next: ResolvedScheme): void {
  if (systemScheme === next) return;
  systemScheme = next;
  // 只有跟随系统时才需要通知，否则配色不变。
  if (mode === "system") notify();
}

export function resolvedScheme(): ResolvedScheme {
  return mode === "system" ? systemScheme : mode;
}

export function currentColors(): ThemePalette {
  return resolvedScheme() === "dark" ? darkColors : lightColors;
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 当前配色的代理。所有 `colors.x` 读取都发生在渲染期或样式工厂内，
 * 因此拿到的是"此刻"的配色，模块加载时不会把值定死。
 */
export const colors: ThemePalette = new Proxy({} as ThemePalette, {
  get(_target, key) {
    return currentColors()[key as keyof ThemePalette];
  },
});

/** 订阅主题模式：模式变化时组件会重渲染。 */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribeTheme, getThemeMode, getThemeMode);
}

/** 订阅解析后的明暗（跟随系统时也会随系统变化）。 */
export function useResolvedScheme(): ResolvedScheme {
  return useSyncExternalStore(subscribeTheme, resolvedScheme, resolvedScheme);
}

export function useThemeColors(): ThemePalette {
  useResolvedScheme();
  return currentColors();
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/**
 * 圆角梯度：xs 用于小标签，md 用于输入框/按钮，lg 用于卡片，xl 用于底部弹层。
 */
export const radius = { xs: 6, sm: 8, md: 12, lg: 16, xl: 22 } as const;
