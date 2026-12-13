#!/usr/bin/env bash
# Seed the Kotlin Gradle plugin into a local Maven repository so Gradle
# plugin resolution never depends on the flaky Plugin Portal marker
# endpoint or on Maven Central mirrors being reachable at build time.
#
# Why this exists (2026-12-13): the release APK and CodeQL Android builds
# kept failing randomly with
#   Plugin [id: 'org.jetbrains.kotlin.jvm', version: '2.1.20'] was not found
# because the portal/mirrors intermittently fail from GitHub-hosted
# runners. The workflows put this local repository FIRST in
# pluginManagement (see the settings patch steps), with the mirrors and
# portal kept behind it as fallbacks.
#
# Version comes from React Native's own gradle/libs.versions.toml.
# Every jar named in the module metadata is downloaded: Gradle selects
# one variant (main, gradle80/81/82/85, ...) based on its own version
# and then only looks for THAT artifact in the repository that provided
# the metadata, so seeding only the main jar is not enough.
#
# The repository root is fixed at
#   ${RUNNER_TEMP:-${TMPDIR:-/tmp}}/badboy-plugin-repo
# and exported to the workflow via LOCAL_PLUGIN_REPO by the caller.
set -euo pipefail

SETTINGS_FILE="$(find node_modules/.pnpm -path '*/@react-native/gradle-plugin/settings.gradle.kts' -print -quit)"
test -n "$SETTINGS_FILE"
PLUGIN_DIR="$(dirname "$SETTINGS_FILE")"
KOTLIN_VERSION="$(grep -E '^kotlin[[:space:]]*=' "$PLUGIN_DIR/gradle/libs.versions.toml" | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/')"
test -n "$KOTLIN_VERSION"

REPO_ROOT="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/badboy-plugin-repo"
REPO_DIR="$REPO_ROOT/org/jetbrains/kotlin/kotlin-gradle-plugin/$KOTLIN_VERSION"
mkdir -p "$REPO_DIR"

download_file() {
  # $1 = artifact file name (relative to this module's directory)
  local file_name="$1"
  local mirror=""
  for mirror in "https://maven-central.storage-download.googleapis.com/maven2" "https://repo1.maven.org/maven2" "https://repo.maven.apache.org/maven2"; do
    if curl --retry 5 --retry-delay 5 --retry-all-errors -fsSL -o "$REPO_DIR/$file_name" "$mirror/org/jetbrains/kotlin/kotlin-gradle-plugin/$KOTLIN_VERSION/$file_name" 2>/dev/null; then
      echo "Seeded $file_name from $mirror"
      return 0
    fi
  done
  return 1
}

download_file "kotlin-gradle-plugin-$KOTLIN_VERSION.pom" || { echo "::error::Could not download kotlin-gradle-plugin $KOTLIN_VERSION POM from any Maven Central mirror."; exit 1; }
if ! download_file "kotlin-gradle-plugin-$KOTLIN_VERSION.module"; then
  echo "::warning::kotlin-gradle-plugin .module metadata unavailable from all mirrors; Gradle will fall back to the POM."
fi

if [ -s "$REPO_DIR/kotlin-gradle-plugin-$KOTLIN_VERSION.module" ]; then
  for artifact in $(grep -o '"name": "[^"]*\.jar"' "$REPO_DIR/kotlin-gradle-plugin-$KOTLIN_VERSION.module" | sed -E 's/.*: "([^"]+)".*/\1/' | sort -u); do
    if ! download_file "$artifact"; then
      case "$artifact" in
        *sources*|*javadoc*) echo "::warning::Optional artifact $artifact unavailable from all mirrors." ;;
        *) echo "::error::Required Kotlin plugin artifact $artifact unavailable from all mirrors."; exit 1 ;;
      esac
    fi
  done
else
  download_file "kotlin-gradle-plugin-$KOTLIN_VERSION.jar" || { echo "::error::Could not download kotlin-gradle-plugin $KOTLIN_VERSION jar from any Maven Central mirror."; exit 1; }
fi

ls -la "$REPO_DIR"
echo "LOCAL_PLUGIN_REPO=$REPO_ROOT"
