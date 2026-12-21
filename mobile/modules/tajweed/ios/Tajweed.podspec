require 'json'
metadata = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))
sdk = metadata.fetch('sdk')
Pod::Spec.new do |s|
  s.name           = 'Tajweed'
  s.version        = metadata.fetch('version')
  s.summary        = 'Expo module wrapping the TajweedFormer Swift package (Quran Lab).'
  s.description    = metadata.fetch('description')
  s.author         = ''
  s.homepage       = sdk.fetch('url')
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # This pod owns the static Swift package. The app embeds only the dynamic Core.
  # `spm_dependency` comes from react-native/scripts/react_native_pods.rb, which Expo's Podfile loads; it is missing
  # only when the podspec is read outside `pod install` (linting), where nothing is built.
  if defined?(spm_dependency)
    spm_dependency(s,
      url: sdk.fetch('url'),
      requirement: { kind: 'exactVersion', version: sdk.fetch('version') },
      products: [sdk.fetch('product')]
    )
  end

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # The SDK ships arm64 only (devices and the arm64 Simulator).
    'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64'
  }

  s.source_files = '**/*.{h,m,swift}'
end
