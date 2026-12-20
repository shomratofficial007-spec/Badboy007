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

test("injectReleaseSigning adds a build-time-conditional env-driven release signingConfig", () => {
  const updated = withAndroidReleaseSigning.injectReleaseSigning(buildGradleTemplate);
  assert.match(
    updated,
    /signingConfigs\s*\{[\s\S]*?release\s*\{[\s\S]*?def releaseKeystorePath = System\.getenv\("ANDROID_KEYSTORE_PATH"\)[\s\S]*?if \(releaseKeystorePath\) \{[\s\S]*?storeFile file\(releaseKeystorePath\)[\s\S]*?storePassword System\.getenv\("ANDROID_KEYSTORE_PASSWORD"\)[\s\S]*?keyAlias System\.getenv\("ANDROID_KEY_ALIAS"\)[\s\S]*?keyPassword System\.getenv\("ANDROID_KEY_PASSWORD"\)/
  );
  const releaseConfigStart = updated.indexOf("release {");
  const releaseConfig = updated.slice(releaseConfigStart, updated.indexOf("debug {", releaseConfigStart));
  assert.doesNotMatch(releaseConfig, /storePassword\s+'/);
});

test("injectReleaseSigning makes buildTypes.release fall back to debug signing without a keystore", () => {
  const updated = withAndroidReleaseSigning.injectReleaseSigning(buildGradleTemplate);
  const releaseBuildType = updated.slice(updated.lastIndexOf("release {"));
  assert.match(
    releaseBuildType,
    /signingConfig\(System\.getenv\("ANDROID_KEYSTORE_PATH"\) \? signingConfigs\.release : signingConfigs\.debug\)/
  );
  assert.doesNotMatch(releaseBuildType, /signingConfig signingConfigs\.(?:release|debug)\s*\n/);
  const debugBuildType = updated.slice(
    updated.indexOf("debug {", updated.indexOf("buildTypes")),
    updated.indexOf("release {", updated.indexOf("buildTypes"))
  );
  assert.match(debugBuildType, /signingConfig signingConfigs\.debug/);
});

test("injectReleaseSigning migrates legacy unconditional signing from an older plugin version", () => {
  const legacy = buildGradleTemplate
    .replace(
      "signingConfigs {",
      `signingConfigs {
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }`
    )
    .replace(
      "signingConfig signingConfigs.debug\n            minifyEnabled",
      "signingConfig signingConfigs.release\n            minifyEnabled"
    );
  const migrated = withAndroidReleaseSigning.injectReleaseSigning(legacy);
  assert.match(migrated, /def releaseKeystorePath = System\.getenv\("ANDROID_KEYSTORE_PATH"\)/);
  assert.match(migrated, /if \(releaseKeystorePath\) \{/);
  assert.match(migrated, /\? signingConfigs\.release : signingConfigs\.debug\)/);
  assert.equal(withAndroidReleaseSigning.injectReleaseSigning(migrated), migrated);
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

test("plugin always registers the mod so keystore-less builds in a prebuilt project keep working", async () => {
  const previous = process.env.ANDROID_KEYSTORE_PATH;
  delete process.env.ANDROID_KEYSTORE_PATH;
  try {
    const config = { name: "badboy", slug: "badboy" };
    const result = withAndroidReleaseSigning(config);
    const mod = result.mods?.android?.appBuildGradle;
    assert.equal(typeof mod, "function");
    const patched = await mod({
      modRequest: {},
      modResults: { contents: buildGradleTemplate },
    });
    // Decision deferred to Gradle build time; nothing reads the keystore
    // path unconditionally, so a keystore-less build falls back to debug.
    assert.match(patched.modResults.contents, /def releaseKeystorePath = System\.getenv\("ANDROID_KEYSTORE_PATH"\)/);
    assert.match(patched.modResults.contents, /\? signingConfigs\.release : signingConfigs\.debug\)/);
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
    assert.match(patched.modResults.contents, /\? signingConfigs\.release : signingConfigs\.debug\)/);
  } finally {
    if (previous !== undefined) process.env.ANDROID_KEYSTORE_PATH = previous;
    else delete process.env.ANDROID_KEYSTORE_PATH;
  }
});
