import { StyleSheet, Text, View } from "react-native";
import { CLI_EXPERIMENT_INSTALL_NOTE, CLI_EXPERIMENT_TITLE, CLI_EXPERIMENT_WARNING } from "@/settings/cli-experimental";
import { colors, radius, spacing } from "@/theme";
import { themedStyles } from "@/themed-styles";

export function CliExperimentalNotice() {
  return <View style={styles.notice}>
    <Text accessibilityRole="header" style={styles.title}>{CLI_EXPERIMENT_TITLE}</Text>
    <Text style={styles.warning}>{CLI_EXPERIMENT_WARNING}</Text>
    <Text style={styles.detail}>{CLI_EXPERIMENT_INSTALL_NOTE}</Text>
  </View>;
}
const styles = themedStyles(() => StyleSheet.create({
  notice: { marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.dangerBorder, backgroundColor: colors.dangerSoft, gap: spacing.xs },
  title: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  warning: { color: colors.text, fontSize: 12, lineHeight: 18 },
  detail: { color: colors.textMuted, fontSize: 11, lineHeight: 16 },
}));
