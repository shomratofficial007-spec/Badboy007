import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const withAndroidReleaseSigning = require("../plugins/with-android-release-signing.js");

const buildGradleTemplate = `android {
    namespace 'com.badboyai.assistant'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            minifyEnabled enableProguardInReleaseBuilds
        }
    }
}
`;

test("injectReleaseSigning adds an env-driven release signingConfig", () => {
  const updated = withAndroidReleaseSigning.injectReleaseSigning(buildGradleTemplate);
  assert.match(
    updated,
    /signingConfigs\s*\{[\s\S]*?release\s*\{[\s\S]*?storeFile file\(System\.getenv\("ANDROID_KEYSTORE_PATH"\)\)[\s\S]*?storePassword System\.getenv\("ANDROID_KEYSTORE_PASSWORD"\)[\s\S]*?keyAlias System\.getenv\("ANDROID_KEY_ALIAS"\)[\s\S]*?keyPassword System\.getenv\("ANDROID_KEY_PASSWORD"\)/
  );
  const releaseConfigStart = updated.indexOf("release {");
  const releaseConfig = updated.slice(releaseConfigStart, updated.indexOf("debug {", releaseConfigStart));
  assert.doesNotMatch(releaseConfig, /storePassword\s+'/);
});

test("injectReleaseSigning points only buildTypes.release at the release key", () => {
  const updated = withAndroidReleaseSigning.injectReleaseSigning(buildGradleTemplate);
  const releaseBuildType = updated.slice(updated.lastIndexOf("release {"));
  assert.match(releaseBuildType, /signingConfig signingConfigs\.release/);
  assert.doesNotMatch(releaseBuildType, /signingConfig signingConfigs\.debug/);
  const debugBuildType = updated.slice(
    updated.indexOf("debug {", updated.indexOf("buildTypes")),
    updated.indexOf("release {", updated.indexOf("buildTypes"))
  );
  assert.match(debugBuildType, /signingConfig signingConfigs\.debug/);
});

test("injectReleaseSigning is idempotent", () => {
  const once = withAndroidReleaseSigning.injectReleaseSigning(buildGradleTemplate);
  const twice = withAndroidReleaseSigning.injectReleaseSigning(once);
  assert.equal(twice, once);
});

test("injectReleaseSigning fails loudly when the Gradle template changes", () => {
  assert.throws(
    () => withAndroidReleaseSigning.injectReleaseSigning("android { }\n"),
    /could not find signingConfigs/
  );
  assert.throws(
    () =>
      withAndroidReleaseSigning.injectReleaseSigning(
        "android { signingConfigs { debug { } } buildTypes { release { } } }"
      ),
    /could not find signingConfig signingConfigs\.debug/
  );
});

test("plugin is a no-op when no release keystore is configured", () => {
  const previous = process.env.ANDROID_KEYSTORE_PATH;
  delete process.env.ANDROID_KEYSTORE_PATH;
  try {
    const config = { name: "badboy", slug: "badboy" };
    assert.equal(withAndroidReleaseSigning(config), config);
  } finally {
    if (previous !== undefined) process.env.ANDROID_KEYSTORE_PATH = previous;
  }
});

test("plugin registers the appBuildGradle mod when a release keystore is configured", async () => {
  const previous = process.env.ANDROID_KEYSTORE_PATH;
  process.env.ANDROID_KEYSTORE_PATH = "/tmp/badboy-release.keystore";
  try {
    const config = { name: "badboy", slug: "badboy" };
    const result = withAndroidReleaseSigning(config);
    const mod = result.mods?.android?.appBuildGradle;
    assert.equal(typeof mod, "function");
    const patched = await mod({
      modRequest: {},
      modResults: { contents: buildGradleTemplate },
    });
    assert.match(patched.modResults.contents, /signingConfig signingConfigs\.release/);
  } finally {
    if (previous !== undefined) process.env.ANDROID_KEYSTORE_PATH = previous;
    else delete process.env.ANDROID_KEYSTORE_PATH;
  }
});
