const {
  createRunOncePlugin,
  withEntitlementsPlist,
  withInfoPlist,
  withPodfile,
  withXcodeProject,
} = require('expo/config-plugins');
const { version, sdk } = require('../package.json');

const phaseName = 'Embed QuranLabCore';
const framework = 'Tajweed/QuranLabCore.framework';

// Earlier prebuilds added the static package directly to the application as well.
// Remove only those links, leaving unrelated Swift packages and targets alone.
function removeLegacyLinks(project, target) {
  const objects = project.hash.project.objects;
  const products = objects.XCSwiftPackageProductDependency ?? {};
  const old = new Set(
    (target.firstTarget.packageProductDependencies ?? [])
      .filter(({ value }) => {
        const product = products[value];
        const ref = objects.XCRemoteSwiftPackageReference?.[product?.package];
        return product?.productName === sdk.product && ref?.repositoryURL?.replaceAll('"', '') === sdk.url;
      })
      .map(({ value }) => value)
  );
  if (!old.size) return;
  const app = target.firstTarget;
  app.packageProductDependencies = app.packageProductDependencies.filter(({ value }) => !old.has(value));
  const links = project.pbxFrameworksBuildPhaseObj(target.uuid);
  links.files = links.files.filter(({ value }) => !old.has(objects.PBXBuildFile[value]?.productRef));
  for (const id of old) {
    const ref = objects.XCRemoteSwiftPackageReference[products[id].package];
    ref.requirement = { kind: 'exactVersion', version: sdk.version };
  }
}

function configureProject(project) {
  const target = project.getFirstTarget();
  const app = target.firstTarget;
  const objects = project.hash.project.objects;
  removeLegacyLinks(project, target);
  const list = project.pbxXCConfigurationList()[app.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
    const settings = project.pbxXCBuildConfigurationSection()[value].buildSettings;
    settings['"EXCLUDED_ARCHS[sdk=iphonesimulator*]"'] = 'x86_64';
  }

  // React Native's spm_dependency already puts TajweedFormer.o in libTajweed.a.
  // Only the dynamic Core needs an additional copy into the app's Frameworks.
  const phases = (objects.PBXCopyFilesBuildPhase ??= {});
  if (app.buildPhases.some(({ value }) => phases[value]?.name?.replaceAll('"', '') === phaseName)) return;
  const file = project.generateUuid();
  const build = project.generateUuid();
  const phase = project.generateUuid();
  objects.PBXFileReference[file] = {
    isa: 'PBXFileReference',
    explicitFileType: 'wrapper.framework',
    path: framework,
    sourceTree: 'BUILT_PRODUCTS_DIR',
  };
  objects.PBXBuildFile[build] = {
    isa: 'PBXBuildFile',
    fileRef: file,
    settings: { ATTRIBUTES: ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] },
  };
  phases[phase] = {
    isa: 'PBXCopyFilesBuildPhase',
    buildActionMask: 2147483647,
    dstPath: '""',
    dstSubfolderSpec: 10,
    files: [{ value: build, comment: 'QuranLabCore.framework' }],
    name: `"${phaseName}"`,
    runOnlyForDeploymentPostprocessing: 0,
  };
  app.buildPhases.push({ value: phase, comment: phaseName });
}

function withTajweed(config, options = {}) {
  const environment = options.appAttestEnvironment ?? 'production';
  if (!['production', 'development'].includes(environment)) throw new Error('Invalid App Attest environment');
  const key = options.iosKey || process.env.QURANLAB_IOS_KEY;
  config = withXcodeProject(config, (cfg) => {
    configureProject(cfg.modResults);
    return cfg;
  });
  config = withPodfile(config, (cfg) => {
    const marker = '# Match old pod resource targets to the application minimum';
    const podfile = cfg.modResults;
    if (podfile.contents.includes(marker)) return cfg;
    const postInstall = /^(\s*)post_install do \|installer\|[ \t]*$/m;
    if (!postInstall.test(podfile.contents)) throw new Error('Missing Expo Podfile post_install hook');
    podfile.contents = podfile.contents.replace(
      postInstall,
      `$&
    ${marker}
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build|
        current = build.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current && Gem::Version.correct?(current) && Gem::Version.new(current) < Gem::Version.new('15.1')
          build.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1'
        end
      end
    end`
    );
    return cfg;
  });
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults['com.apple.developer.devicecheck.appattest-environment'] = environment;
    return cfg;
  });
  return withInfoPlist(config, (cfg) => {
    if (key) cfg.modResults.QuranLabTajweedKey = key;
    else delete cfg.modResults.QuranLabTajweedKey;
    cfg.modResults.NSMicrophoneUsageDescription ||= options.microphonePermission || 'Microphone access for recitation.';
    return cfg;
  });
}

module.exports = createRunOncePlugin(withTajweed, 'tajweed', version);
