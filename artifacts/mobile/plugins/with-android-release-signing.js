const { withAppBuildGradle } = require("expo/config-plugins");

/**
 * Opt-in release APK signing driven by CI environment variables:
 *   ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD,
 *   ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD
 *
 * When ANDROID_KEYSTORE_PATH is absent (local prebuilds and PR builds without
 * secrets) the generated Gradle project is left untouched, so nothing fails
 * before the release keystore is configured. When it is present, a release
 * signingConfig is injected that reads the values from the environment at
 * Gradle execution time, so no password is ever written into build.gradle.
 */
function findBlockEnd(source, openBraceIndex) {
  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    if (source[i] === "{") {
      depth += 1;
    } else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error(
    "with-android-release-signing: unbalanced braces in android/app/build.gradle"
  );
}

function injectReleaseSigning(contents) {
  let updated = contents;

  if (!updated.includes('storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))')) {
    const signingConfigsMatch = /\bsigningConfigs\s*\{/.exec(updated);
    if (!signingConfigsMatch) {
      throw new Error(
        "with-android-release-signing: could not find signingConfigs in android/app/build.gradle"
      );
    }
    const insertAt = signingConfigsMatch.index + signingConfigsMatch[0].length;
    const releaseConfig = `
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }`;
    updated = updated.slice(0, insertAt) + releaseConfig + updated.slice(insertAt);
  }

  const buildTypesMatch = /\bbuildTypes\s*\{/.exec(updated);
  if (!buildTypesMatch) {
    throw new Error(
      "with-android-release-signing: could not find buildTypes in android/app/build.gradle"
    );
  }
  const buildTypesOpen = updated.indexOf("{", buildTypesMatch.index);
  const buildTypesEnd = findBlockEnd(updated, buildTypesOpen);
  const buildTypesBlock = updated.slice(buildTypesMatch.index, buildTypesEnd + 1);
  const releaseMatch = /\brelease\s*\{/.exec(buildTypesBlock);
  if (!releaseMatch) {
    throw new Error(
      "with-android-release-signing: could not find buildTypes.release in android/app/build.gradle"
    );
  }
  const releaseOpen = buildTypesMatch.index + releaseMatch.index + releaseMatch[0].length - 1;
  const releaseEnd = findBlockEnd(updated, releaseOpen);
  const releaseBlock = updated.slice(releaseOpen, releaseEnd + 1);

  if (!/\bsigningConfig\s+signingConfigs\.release\b/.test(releaseBlock)) {
    const debugSigning = /\bsigningConfig\s+signingConfigs\.debug\b/;
    if (!debugSigning.test(releaseBlock)) {
      throw new Error(
        "with-android-release-signing: could not find signingConfig signingConfigs.debug in buildTypes.release"
      );
    }
    const patchedRelease = releaseBlock.replace(
      debugSigning,
      "signingConfig signingConfigs.release"
    );
    updated = updated.slice(0, releaseOpen) + patchedRelease + updated.slice(releaseEnd + 1);
  }

  return updated;
}

module.exports = function withAndroidReleaseSigning(config) {
  if (!process.env.ANDROID_KEYSTORE_PATH) {
    return config;
  }
  return withAppBuildGradle(config, (config) => {
    config.modResults.contents = injectReleaseSigning(config.modResults.contents);
    return config;
  });
};

module.exports.injectReleaseSigning = injectReleaseSigning;
