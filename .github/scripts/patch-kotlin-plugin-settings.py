#!/usr/bin/env python3
"""Patch a Gradle settings file that has a pluginManagement block.

Adds the locally seeded Kotlin Gradle plugin Maven repository (path in
LOCAL_PLUGIN_REPO) to the pluginManagement repositories and adds a
resolutionStrategy that maps the `org.jetbrains.kotlin.jvm` plugin id
to the `org.jetbrains.kotlin:kotlin-gradle-plugin` module.

This is needed for included Gradle builds (for example the
expo-modules-autolinking included build) whose build scripts request
the Kotlin JVM plugin by id/version while the Gradle Plugin Portal
marker endpoint is intermittently unavailable on GitHub runners.

Usage: patch-kotlin-plugin-settings.py <settings.gradle.kts>...
"""
import os
import pathlib
import sys

ANCHOR = "  repositories {\n    mavenCentral()"


def patch(path: pathlib.Path) -> None:
    text = path.read_text()

    marker = "pluginManagement {"
    if marker not in text:
        raise SystemExit(f"Could not locate pluginManagement block in {path}")

    # Map the Kotlin JVM plugin id to the Maven module coordinates so
    # resolution does not depend on the Plugin Portal marker endpoint.
    if "org.jetbrains.kotlin:kotlin-gradle-plugin" not in text:
        strategy = (
            "\nresolutionStrategy {\n"
            "    eachPlugin {\n"
            "        if (requested.id.id == \"org.jetbrains.kotlin.jvm\") {\n"
            "            useModule(\"org.jetbrains.kotlin:kotlin-gradle-plugin:${requested.version}\")\n"
            "        }\n"
            "    }\n"
            "}\n"
        )
        text = text.replace(marker, marker + strategy, 1)

    # Prefer the locally seeded repository, keeping the existing
    # repositories (Maven Central, Google, Gradle Plugin Portal) behind it.
    # Put Maven Central mirrors ahead of mavenCentral(): repo.maven.apache.org
    # rate-limits GitHub runners (HTTP 429), including for transitive
    # Kotlin plugin dependencies (kotlin-gradle-plugin-idea, etc.).
    if "badboy-plugin-repo" not in text:
        local_repo = os.environ.get("LOCAL_PLUGIN_REPO", "")
        if not local_repo:
            raise SystemExit(
                "LOCAL_PLUGIN_REPO is not set; the Kotlin plugin seed step must run first."
            )
        if ANCHOR not in text:
            raise SystemExit(f"Could not locate pluginManagement repositories in {path}")
        text = text.replace(
            ANCHOR,
            "  repositories {\n"
            f'    maven {{ url = uri("{local_repo}") }}\n'
            '    maven("https://maven-central.storage-download.googleapis.com/maven2/")\n'
            '    maven("https://repo1.maven.org/maven2")\n'
            "    mavenCentral()",
            1,
        )

    path.write_text(text)
    print(f"Patched Kotlin plugin resolution in {path}")


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("usage: patch-kotlin-plugin-settings.py <settings.gradle.kts>...")
    for arg in sys.argv[1:]:
        patch(pathlib.Path(arg))


if __name__ == "__main__":
    main()
