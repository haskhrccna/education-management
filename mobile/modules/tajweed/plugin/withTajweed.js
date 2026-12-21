/**
 * Config plugin for the local Tajweed module (Quran Lab TajweedFormer).
 *
 * iOS
 *  - Adds the TajweedFormer Swift package (4.1.1) to the app target, so the app links it and embeds the
 *    QuranLabCore.xcframework. (The module's podspec also adds it to the Tajweed pod, which only compiles against
 *    it: with static pods nothing would link or embed the dynamic Core otherwise.)
 *  - Adds the App Attest entitlement: attested installs get the Neural Engine, and apps registered at
 *    sdk.quranlab.ai from 2026-11-23 get no model in production without it.
 *  - Excludes x86_64 from Simulator builds (the SDK ships arm64 only).
 *  - Writes the key to Info.plist (QuranLabTajweedKey) when one is given.
 *  - Sets NSMicrophoneUsageDescription only when the app has none.
 *
 * Android
 *  - Raises minSdkVersion to 26 (the AAR's minimum).
 *  - Writes the key to the manifest (meta-data ai.quranlab.TAJWEED_KEY) when one is given.
 *
 * Options (all optional):
 *  - iosKey / androidKey: keys from sdk.quranlab.ai. Default: env QURANLAB_IOS_KEY / QURANLAB_ANDROID_KEY at
 *    prebuild time (set them as EAS environment variables), so no key is committed. Without a key the build still
 *    works and JS must pass one to prepare({ key }).
 *  - appAttestEnvironment: 'production' (default) or 'development'.
 *  - microphonePermission: text for NSMicrophoneUsageDescription when the app sets none.
 */
const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withEntitlementsPlist,
  withGradleProperties,
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');

const PACKAGE_URL = 'https://github.com/Quran-Lab/tajweedformer-apple';
const PACKAGE_VERSION = '4.1.1';
const PRODUCT = 'TajweedFormer';
const ANDROID_MIN_SDK = 26;
const ANDROID_KEY_META = 'ai.quranlab.TAJWEED_KEY';
const IOS_KEY_PLIST = 'QuranLabTajweedKey';
const APP_ATTEST_ENTITLEMENT = 'com.apple.developer.devicecheck.appattest-environment';

const quote = (s) => `"${s}"`;
const unquote = (s) => (typeof s === 'string' ? s.replace(/^"(.*)"$/, '$1') : s);

/** Adds the Swift package and its product to the app's main target. Idempotent. */
function addSwiftPackage(project) {
  const objects = project.hash.project.objects;
  objects.XCRemoteSwiftPackageReference = objects.XCRemoteSwiftPackageReference || {};
  objects.XCSwiftPackageProductDependency = objects.XCSwiftPackageProductDependency || {};
  objects.PBXBuildFile = objects.PBXBuildFile || {};

  const pkgComment = 'XCRemoteSwiftPackageReference "tajweedformer-apple"';

  // 1. The package reference, on the project.
  let pkgId = Object.keys(objects.XCRemoteSwiftPackageReference).find(
    (id) => !id.endsWith('_comment') && unquote(objects.XCRemoteSwiftPackageReference[id].repositoryURL) === PACKAGE_URL
  );
  if (!pkgId) {
    pkgId = project.generateUuid();
    objects.XCRemoteSwiftPackageReference[pkgId] = {
      isa: 'XCRemoteSwiftPackageReference',
      repositoryURL: quote(PACKAGE_URL),
      requirement: { kind: 'exactVersion', version: PACKAGE_VERSION },
    };
    objects.XCRemoteSwiftPackageReference[`${pkgId}_comment`] = pkgComment;
  } else {
    objects.XCRemoteSwiftPackageReference[pkgId].requirement = { kind: 'exactVersion', version: PACKAGE_VERSION };
  }

  const projectSection = project.pbxProjectSection();
  const projectId = Object.keys(projectSection).find((id) => !id.endsWith('_comment'));
  const pbxProject = projectSection[projectId];
  pbxProject.packageReferences = pbxProject.packageReferences || [];
  if (!pbxProject.packageReferences.some((ref) => ref.value === pkgId)) {
    pbxProject.packageReferences.push({ value: pkgId, comment: pkgComment });
  }

  // 2. The product, on the main target.
  const { uuid: targetId, firstTarget: target } = project.getFirstTarget();
  let productId = Object.keys(objects.XCSwiftPackageProductDependency).find(
    (id) =>
      !id.endsWith('_comment') &&
      objects.XCSwiftPackageProductDependency[id].package === pkgId &&
      unquote(objects.XCSwiftPackageProductDependency[id].productName) === PRODUCT
  );
  if (!productId) {
    productId = project.generateUuid();
    objects.XCSwiftPackageProductDependency[productId] = {
      isa: 'XCSwiftPackageProductDependency',
      package: pkgId,
      package_comment: pkgComment,
      productName: PRODUCT,
    };
    objects.XCSwiftPackageProductDependency[`${productId}_comment`] = PRODUCT;
  }
  target.packageProductDependencies = target.packageProductDependencies || [];
  if (!target.packageProductDependencies.some((dep) => dep.value === productId)) {
    target.packageProductDependencies.push({ value: productId, comment: PRODUCT });
  }

  // 3. Link it: a build file in the target's Frameworks phase.
  const buildFileComment = `${PRODUCT} in Frameworks`;
  let buildFileId = Object.keys(objects.PBXBuildFile).find(
    (id) => !id.endsWith('_comment') && objects.PBXBuildFile[id].productRef === productId
  );
  if (!buildFileId) {
    buildFileId = project.generateUuid();
    objects.PBXBuildFile[buildFileId] = { isa: 'PBXBuildFile', productRef: productId, productRef_comment: PRODUCT };
    objects.PBXBuildFile[`${buildFileId}_comment`] = buildFileComment;
  }
  const frameworks = project.pbxFrameworksBuildPhaseObj(targetId);
  if (!frameworks) throw new Error('[withTajweed] The app target has no Frameworks build phase.');
  frameworks.files = frameworks.files || [];
  if (!frameworks.files.some((f) => f.value === buildFileId)) {
    frameworks.files.push({ value: buildFileId, comment: buildFileComment });
  }
}

/** The SDK has no x86_64 slice: keep Simulator builds arm64 only. */
function excludeIntelSimulator(project) {
  const { firstTarget: target } = project.getFirstTarget();
  const configList = project.pbxXCConfigurationList()[target.buildConfigurationList];
  const configs = project.pbxXCBuildConfigurationSection();
  for (const { value } of configList.buildConfigurations) {
    const settings = configs[value].buildSettings;
    settings['"EXCLUDED_ARCHS[sdk=iphonesimulator*]"'] = 'x86_64';
  }
}

const withTajweedIos = (config, props) => {
  config = withXcodeProject(config, (cfg) => {
    addSwiftPackage(cfg.modResults);
    excludeIntelSimulator(cfg.modResults);
    return cfg;
  });

  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults[APP_ATTEST_ENTITLEMENT] = props.appAttestEnvironment;
    return cfg;
  });

  config = withInfoPlist(config, (cfg) => {
    if (props.iosKey) cfg.modResults[IOS_KEY_PLIST] = props.iosKey;
    else delete cfg.modResults[IOS_KEY_PLIST];
    if (!cfg.modResults.NSMicrophoneUsageDescription) {
      cfg.modResults.NSMicrophoneUsageDescription = props.microphonePermission;
    }
    return cfg;
  });

  return config;
};

const withTajweedAndroid = (config, props) => {
  config = withGradleProperties(config, (cfg) => {
    const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === 'android.minSdkVersion');
    if (!existing) {
      cfg.modResults.push({ type: 'property', key: 'android.minSdkVersion', value: String(ANDROID_MIN_SDK) });
    } else if (Number(existing.value) < ANDROID_MIN_SDK) {
      existing.value = String(ANDROID_MIN_SDK);
    }
    return cfg;
  });

  config = withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    if (props.androidKey) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, ANDROID_KEY_META, props.androidKey);
    } else {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(app, ANDROID_KEY_META);
    }
    return cfg;
  });

  return config;
};

const withTajweed = (config, options = {}) => {
  const props = {
    iosKey: options.iosKey || process.env.QURANLAB_IOS_KEY || null,
    androidKey: options.androidKey || process.env.QURANLAB_ANDROID_KEY || null,
    appAttestEnvironment: options.appAttestEnvironment || 'production',
    microphonePermission: options.microphonePermission || 'The app needs the microphone to hear your Quran recitation.',
  };
  if (!['production', 'development'].includes(props.appAttestEnvironment)) {
    throw new Error(`[withTajweed] appAttestEnvironment must be 'production' or 'development'.`);
  }
  config = withTajweedIos(config, props);
  config = withTajweedAndroid(config, props);
  return config;
};

module.exports = createRunOncePlugin(withTajweed, 'tajweed', '0.1.0');
module.exports.addSwiftPackage = addSwiftPackage;
