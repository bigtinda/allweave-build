// Paper & Ink Workspace — Flutter theme template.
// Copy into a new Flutter project and replace the brand name/mark.
// This file is documentation; it is not compiled as part of Leevis.

import 'package:flutter/material.dart';

abstract final class TemplateColors {
  static const Color seed = Color(0xFF111113);
  static const Color accent = Color(0xFF2F6FED);
}

abstract final class TemplateSpacing {
  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 20;
  static const double xxl = 24;
  static const double xxxl = 32;
  static const double huge = 40;
}

abstract final class TemplateRadius {
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 20;
  static const double card = 24;
  static const double xxl = 28;
  static const double full = 999;
}

abstract final class TemplateDurations {
  static const Duration short = Duration(milliseconds: 100);
  static const Duration medium = Duration(milliseconds: 200);
  static const Duration long = Duration(milliseconds: 300);
}

abstract final class TemplateCurves {
  static const Curve standard = Cubic(0.2, 0, 0, 1);
  static const Curve decelerate = Cubic(0, 0, 0, 1);
  static const Curve accelerate = Cubic(0.3, 0, 1, 1);
  static const Curve emphasizedDecelerate = Cubic(0.05, 0.7, 0.1, 1);
  static const Curve emphasizedAccelerate = Cubic(0.3, 0, 0.8, 0.15);
}

abstract final class TemplateFonts {
  static const List<String> brand = <String>[
    'Georgia',
    'Noto Serif CJK SC',
    'Songti SC',
    'SimSun',
    'serif',
  ];

  static const List<String> body = <String>[
    'Noto Sans CJK SC',
    'Microsoft YaHei UI',
    'PingFang SC',
    'sans-serif',
  ];
}

ThemeData buildTemplateTheme(Brightness brightness) {
  final light = brightness == Brightness.light;
  final scheme = ColorScheme.fromSeed(
    seedColor: TemplateColors.seed,
    brightness: brightness,
  ).copyWith(
    primary: light ? const Color(0xFF111113) : const Color(0xFFF5F5F5),
    onPrimary: light ? Colors.white : const Color(0xFF111113),
    secondary: light ? const Color(0xFF5F5F63) : const Color(0xFFC8C8CE),
    onSecondary: light ? Colors.white : const Color(0xFF111113),
    secondaryContainer:
        light ? const Color(0xFFEFEFF1) : const Color(0xFF242428),
    onSecondaryContainer:
        light ? const Color(0xFF111113) : const Color(0xFFF5F5F5),
    tertiary: light ? TemplateColors.accent : const Color(0xFF8AB4F8),
    onTertiary: light ? Colors.white : const Color(0xFF10233F),
    tertiaryContainer:
        light ? const Color(0xFFE8F0FE) : const Color(0xFF1B2B45),
    onTertiaryContainer:
        light ? const Color(0xFF174EA6) : const Color(0xFFD8E5FF),
    error: light ? const Color(0xFFB3261E) : const Color(0xFFFFB4AB),
    onError: light ? Colors.white : const Color(0xFF690005),
    errorContainer:
        light ? const Color(0xFFFCE8E7) : const Color(0xFF3A1614),
    onErrorContainer:
        light ? const Color(0xFF8C1D18) : const Color(0xFFFFDAD6),
    surface: light ? const Color(0xFFF5F5F5) : const Color(0xFF0E0E10),
    onSurface: light ? const Color(0xFF111113) : const Color(0xFFF5F5F5),
    onSurfaceVariant:
        light ? const Color(0xFF6B6B70) : const Color(0xFFA6A6AC),
    surfaceContainerLowest:
        light ? Colors.white : const Color(0xFF08080A),
    surfaceContainerLow:
        light ? Colors.white : const Color(0xFF151517),
    surfaceContainer:
        light ? Colors.white : const Color(0xFF1A1A1D),
    surfaceContainerHigh:
        light ? Colors.white : const Color(0xFF202024),
    surfaceContainerHighest:
        light ? const Color(0xFFEDEDEF) : const Color(0xFF2A2A2E),
    outline: light ? const Color(0xFFD7D7DB) : const Color(0xFF44444A),
    outlineVariant:
        light ? const Color(0xFFE8E8EA) : const Color(0xFF2D2D32),
    inverseSurface:
        light ? const Color(0xFF1A1A1A) : const Color(0xFFF5F5F5),
    onInverseSurface:
        light ? const Color(0xFFF7F7F8) : const Color(0xFF111113),
  );

  final text = Typography.material2021()
      .black
      .copyWith(
        headlineMedium: const TextStyle(
          fontSize: 28,
          height: 36 / 28,
          fontWeight: FontWeight.w600,
        ),
        titleLarge: const TextStyle(
          fontSize: 22,
          height: 28 / 22,
          fontWeight: FontWeight.w600,
        ),
        titleMedium: const TextStyle(
          fontSize: 16,
          height: 1.5,
          fontWeight: FontWeight.w600,
        ),
        bodyLarge: const TextStyle(
          fontSize: 16,
          height: 26 / 16,
          fontWeight: FontWeight.w400,
        ),
        bodyMedium: const TextStyle(
          fontSize: 14,
          height: 22 / 14,
          fontWeight: FontWeight.w400,
        ),
        bodySmall: const TextStyle(
          fontSize: 12,
          height: 18 / 12,
          fontWeight: FontWeight.w400,
        ),
        labelLarge: const TextStyle(
          fontSize: 14,
          height: 20 / 14,
          fontWeight: FontWeight.w600,
        ),
        labelMedium: const TextStyle(
          fontSize: 12,
          height: 16 / 12,
          fontWeight: FontWeight.w600,
        ),
      )
      .apply(
        bodyColor: scheme.onSurface,
        displayColor: scheme.onSurface,
        fontFamilyFallback: TemplateFonts.body,
      );

  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    scaffoldBackgroundColor: scheme.surface,
    textTheme: text,
    appBarTheme: AppBarThemeData(
      toolbarHeight: 64,
      centerTitle: true,
      elevation: 0,
      scrolledUnderElevation: 0,
      backgroundColor: scheme.surface,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: text.titleLarge?.copyWith(
        fontWeight: FontWeight.w600,
        color: scheme.onSurface,
      ),
    ),
    inputDecorationTheme: InputDecorationThemeData(
      filled: true,
      fillColor: scheme.surfaceContainerHighest,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: TemplateSpacing.lg,
        vertical: TemplateSpacing.lg,
      ),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
        borderSide: BorderSide.none,
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
        borderSide: BorderSide.none,
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
        borderSide: BorderSide(color: scheme.onSurface, width: 1.5),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
        borderSide: BorderSide(color: scheme.error, width: 1.5),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
        borderSide: BorderSide(color: scheme.error, width: 1.5),
      ),
      labelStyle: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
      floatingLabelStyle: text.bodySmall?.copyWith(color: scheme.onSurface),
      errorStyle: text.bodySmall?.copyWith(color: scheme.error),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(64, 52),
        padding: const EdgeInsets.symmetric(horizontal: TemplateSpacing.xxl),
        shape: const StadiumBorder(),
        textStyle: text.labelLarge?.copyWith(fontSize: 16),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 48),
        shape: const StadiumBorder(),
        side: BorderSide(color: scheme.outline),
        textStyle: text.labelLarge,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 44),
        shape: const StadiumBorder(),
        textStyle: text.labelLarge,
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
        iconSize: const WidgetStatePropertyAll(24),
        shape: const WidgetStatePropertyAll(CircleBorder()),
      ),
    ),
    cardTheme: CardThemeData(
      elevation: 0,
      color: scheme.surfaceContainerLow,
      surfaceTintColor: Colors.transparent,
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.card),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: scheme.surfaceContainerLow,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.xxl),
      ),
      insetPadding: const EdgeInsets.symmetric(
        horizontal: TemplateSpacing.xxl,
        vertical: TemplateSpacing.xxl,
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: scheme.inverseSurface,
      contentTextStyle: text.bodyMedium?.copyWith(
        color: scheme.onInverseSurface,
      ),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(TemplateRadius.md),
      ),
      insetPadding: const EdgeInsets.fromLTRB(
        TemplateSpacing.lg,
        0,
        TemplateSpacing.lg,
        TemplateSpacing.lg,
      ),
    ),
    dividerTheme: DividerThemeData(
      color: scheme.outlineVariant,
      thickness: 1,
      space: 1,
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: scheme.onSurface,
      linearTrackColor: scheme.surfaceContainerHighest,
      circularTrackColor: scheme.surfaceContainerHighest,
    ),
    chipTheme: ChipThemeData(
      backgroundColor: scheme.surfaceContainerLow,
      selectedColor: scheme.primary,
      shape: const StadiumBorder(),
      side: BorderSide(color: scheme.outlineVariant),
      labelStyle: text.labelMedium?.copyWith(color: scheme.onSurfaceVariant),
      showCheckmark: false,
    ),
    visualDensity: VisualDensity.standard,
    materialTapTargetSize: MaterialTapTargetSize.padded,
  );
}

/// Brand wordmark — use only for the product name, never body text.
TextStyle templateWordmark(BuildContext context, {double size = 30}) {
  final scheme = Theme.of(context).colorScheme;
  return TextStyle(
    fontFamily: 'serif',
    fontFamilyFallback: TemplateFonts.brand,
    fontSize: size,
    height: 1,
    fontWeight: FontWeight.w600,
    letterSpacing: 0.2,
    color: scheme.onSurface,
  );
}
