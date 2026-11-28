import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, PropsWithChildren, ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";

export function Screen({ children, scroll = false }: PropsWithChildren<{ scroll?: boolean }>) {
  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      {scroll ? (
        <KeyboardAwareScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          bottomOffset={spacing.lg}
        >
          {children}
        </KeyboardAwareScrollView>
      ) : children}
    </SafeAreaView>
  );
}

/**
 * 页面标题栏：左侧大标题（iOS 大标题风格），右侧圆形图标按钮。
 * `subtitle` 用于承载一行说明（例如当前作品名），避免再单独堆一条横栏。
 */
export function Header({
  title,
  subtitle,
  action,
  onBack,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  onBack?: () => void;
}) {
  // 订阅明暗：标题与返回按钮的颜色在渲染期取当前配色。
  useResolvedScheme();
  return (
    <View style={styles.header}>
      <View style={styles.headerLeading}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} hitSlop={spacing.sm} style={styles.headerBack}>
            <Ionicons name="chevron-back" size={26} color={colors.primary} />
            <Text style={styles.headerBackText}>返回</Text>
          </Pressable>
        ) : null}
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={styles.headerSubtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
      </View>
      {action ? <View style={styles.headerActions}>{action}</View> : null}
    </View>
  );
}

/** iOS 风格的圆形图标按钮（36pt，浅色底）。 */
export function IconButton({
  name,
  label,
  onPress,
  disabled = false,
  loading = false,
  tint = "primary",
  size = 21,
  style,
}: {
  name: ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  /** primary 用于主要动作，muted 用于次要/关闭。 */
  tint?: "primary" | "muted" | "danger";
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const tinted = tint === "primary" ? colors.primary : tint === "danger" ? colors.danger : colors.textMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, { opacity: disabled ? 0.4 : 1 }, pressed && styles.pressed, style]}
    >
      {loading ? <ActivityIndicator size="small" color={tinted} /> : <Ionicons name={name} size={size} color={tinted} />}
    </Pressable>
  );
}

/**
 * 带标签的输入框。
 *
 * 调用方传入的 `style` 只会**合并**在默认样式之后，而不是覆盖：默认样式里带着
 * 文字颜色，被整体覆盖后输入框就没有颜色了，会跟随系统默认色——表现为
 * 应用深色模式下字是黑的、切到浅色反而变白。文字色在这里显式给出。
 */
export function Field({ label, style, multiline, ...props }: TextInputProps & { label: string }) {
  // 订阅明暗：切换模式后输入框自身必须重渲染，否则会保留旧的文字颜色。
  useResolvedScheme();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        cursorColor={colors.primary}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        {...props}
        style={[styles.input, multiline && styles.inputMultiline, { color: colors.text }, style]}
      />
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  loading = false,
  size = "medium",
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  loading?: boolean;
  /** small 用于工具栏里的次要动作（32pt 高）。 */
  size?: "medium" | "small";
  icon?: ComponentProps<typeof Ionicons>["name"];
  style?: StyleProp<ViewStyle>;
}) {
  const isSecondary = variant === "secondary";
  const isDanger = variant === "danger";
  const foreground = isSecondary ? colors.primary : colors.onPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        size === "small" && styles.buttonSmall,
        variant === "primary" && styles.buttonPrimary,
        isSecondary && styles.buttonSecondary,
        isDanger && styles.buttonDanger,
        (pressed || disabled) && styles.buttonPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === "small" ? 15 : 17} color={foreground} /> : null}
          <Text style={[styles.buttonText, size === "small" && styles.buttonTextSmall, { color: foreground }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

/** iOS 分组列表的卡片容器：表面色、16 圆角、无描边。 */
export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, action }: PropsWithChildren<{ action?: ReactNode }>) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {action}
    </View>
  );
}

export function EmptyState({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {action}
    </View>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.errorNotice}>
      <View style={styles.errorCopy}>
        <Ionicons name="alert-circle" size={18} color={colors.danger} />
        <Text style={styles.errorText}>{message}</Text>
      </View>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryButton}>
          <Text style={styles.retryText}>重试</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * 底部弹层的遮罩。遮罩是铺满全屏的兄弟节点并排在内容之前，内容自然盖在它上面，
 * 因此点击内容不会命中遮罩，点击内容之外才会关闭。
 *
 * 不要退回"用 Pressable 包住整个弹层、再给内容加 onStartShouldSetResponder"的写法：
 * 那样会在触摸开始时抢走 JS responder，慢速拖动就会挡住内部 ScrollView 的滚动，
 * 表现为滚动时灵时不灵。
 */
export function SheetBackdrop({ onPress, children }: PropsWithChildren<{ onPress: () => void }>) {
  return (
    <View style={styles.sheetBackdrop}>
      <Pressable accessibilityLabel="关闭弹层" style={StyleSheet.absoluteFill} onPress={onPress} />
      {children}
    </View>
  );
}

/** 底部弹层容器：表面色、顶部大圆角、内部裁切，顶部带 iOS 的抓手条。 */
export function Sheet({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <View style={[styles.sheet, style]}>
      <View style={styles.grabber} />
      {children}
    </View>
  );
}

/** 弹层标题行：标题 + 可选副标题 + 右侧动作（关闭、新建等）。 */
export function SheetHeader({
  title,
  subtitle,
  leading,
  actions,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <View style={styles.sheetHeader}>
      {leading}
      <View style={styles.sheetTitleWrap}>
        <Text style={styles.sheetTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={styles.sheetSubtitle} numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {actions ? <View style={styles.headerActions}>{actions}</View> : null}
    </View>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  sheetBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.overlay },
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { paddingBottom: 40 },
  header: {
    minHeight: 56,
    paddingRight: spacing.md,
    paddingLeft: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  headerLeading: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  headerBack: { minHeight: 44, flexDirection: "row", alignItems: "center", marginLeft: -spacing.md, marginRight: spacing.xs },
  headerBackText: { color: colors.primary, fontSize: 16, fontWeight: "600", marginLeft: -2 },
  headerCopy: { flex: 1, minWidth: 0, gap: 1 },
  headerTitle: { color: colors.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.4 },
  headerSubtitle: { color: colors.textMuted, fontSize: 13 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: colors.surfaceMuted,
  },
  pressed: { opacity: 0.6 },
  field: { gap: spacing.xs + 2 },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: "600", paddingHorizontal: spacing.xs },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  inputMultiline: { minHeight: 88 },
  button: {
    minHeight: 46,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
  },
  buttonSmall: { minHeight: 34, paddingHorizontal: spacing.md, paddingVertical: 6 },
  buttonPrimary: { backgroundColor: colors.primary },
  buttonSecondary: { backgroundColor: colors.primarySoft },
  buttonDanger: { backgroundColor: colors.danger },
  buttonPressed: { opacity: 0.6 },
  buttonText: { fontSize: 16, fontWeight: "700" },
  buttonTextSmall: { fontSize: 14 },
  card: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, marginBottom: spacing.sm, paddingHorizontal: spacing.xs },
  sectionTitle: { flex: 1, color: colors.textMuted, fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.lg, padding: spacing.xl },
  emptyTitle: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: "center" },
  errorNotice: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.md,
  },
  errorCopy: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  errorText: { flex: 1, color: colors.danger, fontSize: 13, lineHeight: 19 },
  retryButton: { minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center" },
  retryText: { color: colors.danger, fontSize: 14, fontWeight: "700" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    overflow: "hidden",
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 5,
    borderRadius: 3,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    backgroundColor: colors.border,
  },
  sheetHeader: {
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  sheetTitleWrap: { flex: 1, minWidth: 0 },
  sheetTitle: { color: colors.text, fontSize: 19, fontWeight: "700" },
  sheetSubtitle: { marginTop: 2, color: colors.textMuted, fontSize: 12 },
}));
