const { sdk } = require('../package.json');

jest.mock('expo/config-plugins', () => {
  const mod = (key) => (config, apply) => {
    config[key] = apply({ modResults: config[key] }).modResults;
    return config;
  };
  return {
    createRunOncePlugin: (plugin) => plugin,
    withInfoPlist: mod('plist'),
    withEntitlementsPlist: mod('entitlements'),
    withXcodeProject: mod('project'),
    withPodfile: mod('podfile'),
  };
});
const withTajweed = require('../plugin/withTajweed');

function fixture() {
  const app = {
    buildConfigurationList: 'main',
    buildPhases: [],
    packageProductDependencies: [{ value: 'sdk' }, { value: 'other' }],
  };
  const links = { files: [{ value: 'legacy' }, { value: 'keep' }] };
  const objects = {
    PBXFileReference: {},
    PBXBuildFile: { legacy: { productRef: 'sdk' }, keep: { productRef: 'other' } },
    XCSwiftPackageProductDependency: { sdk: { package: 'source', productName: sdk.product } },
    XCRemoteSwiftPackageReference: { source: { repositoryURL: `"${sdk.url}"` } },
  };
  let serial = 0;
  const settings = {};
  return {
    project: {
      hash: { project: { objects } },
      getFirstTarget: () => ({ uuid: 'app', firstTarget: app }),
      pbxFrameworksBuildPhaseObj: () => links,
      pbxXCConfigurationList: () => ({ main: { buildConfigurations: [{ value: 'debug' }] } }),
      pbxXCBuildConfigurationSection: () => ({ debug: { buildSettings: settings } }),
      generateUuid: () => `id${serial++}`,
    },
    podfile: { contents: '  post_install do |installer|\n  end' },
    plist: { NSMicrophoneUsageDescription: 'Existing permission' },
    entitlements: {},
  };
}

test('repeated prebuild removes the legacy static link and embeds one signed Core', () => {
  const config = fixture();
  withTajweed(config);
  withTajweed(config);
  const { project, podfile } = config;
  expect(project.pbxFrameworksBuildPhaseObj().files).toEqual([{ value: 'keep' }]);
  expect(project.getFirstTarget().firstTarget.packageProductDependencies).toEqual([{ value: 'other' }]);
  const objects = project.hash.project.objects;
  const phases = Object.values(objects.PBXCopyFilesBuildPhase);
  expect(phases).toHaveLength(1);
  expect(phases[0].dstSubfolderSpec).toBe(10);
  const build = objects.PBXBuildFile[phases[0].files[0].value];
  expect(build.settings.ATTRIBUTES).toContain('CodeSignOnCopy');
  expect(objects.PBXFileReference[build.fileRef].path).toBe('Tajweed/QuranLabCore.framework');
  expect(podfile.contents.match(/installer\.pods_project\.targets\.each/g)).toHaveLength(1);
});

test('prebuild removes stale keys and preserves an existing permission description', () => {
  const config = fixture();
  const original = process.env.QURANLAB_IOS_KEY;
  try {
    delete process.env.QURANLAB_IOS_KEY;
    withTajweed(config, { iosKey: 'fixture', appAttestEnvironment: 'development' });
    expect(config.plist.QuranLabTajweedKey).toBe('fixture');
    expect(config.entitlements['com.apple.developer.devicecheck.appattest-environment']).toBe('development');
    withTajweed(config);
    expect(config.plist).toEqual({ NSMicrophoneUsageDescription: 'Existing permission' });
    expect(config.entitlements['com.apple.developer.devicecheck.appattest-environment']).toBe('production');
    expect(() => withTajweed(config, { appAttestEnvironment: 'other' })).toThrow(/Attest/);
  } finally {
    if (original !== undefined) process.env.QURANLAB_IOS_KEY = original;
  }
});
