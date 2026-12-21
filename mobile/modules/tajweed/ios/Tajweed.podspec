Pod::Spec.new do |s|
  s.name           = 'Tajweed'
  s.version        = '0.1.0'
  s.summary        = 'Expo module wrapping the TajweedFormer Swift package (Quran Lab).'
  s.description    = 'On-device Quranic recitation recognition through Quran Lab TajweedFormer 4.1.1.'
  s.author         = ''
  s.homepage       = 'https://github.com/Quran-Lab/tajweedformer-apple'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # The SDK is a Swift package only (no CocoaPod). React Native's helper adds it to this pod's target so the
  # wrapper compiles against it. With static pods (Expo's default) the app target must also link the product and
  # embed QuranLabCore.xcframework: the config plugin (plugin/withTajweed.js) adds it to the app target too.
  # `spm_dependency` comes from react-native/scripts/react_native_pods.rb, which Expo's Podfile loads; it is missing
  # only when the podspec is read outside `pod install` (linting), where nothing is built.
  if defined?(spm_dependency)
    spm_dependency(s,
      url: 'https://github.com/Quran-Lab/tajweedformer-apple',
      requirement: { kind: 'exactVersion', version: '4.1.1' },
      products: ['TajweedFormer']
    )
  end

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # The SDK ships arm64 only (devices and the arm64 Simulator).
    'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64'
  }

  s.source_files = '**/*.{h,m,swift}'
end
