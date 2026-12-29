const { readFileSync, lstatSync } = require('node:fs')
const { isAbsolute } = require('node:path')
const { default: withMaps } = require('react-native-maps/app.plugin')

// Use separate, platform-restricted Maps SDK client keys. The web and
// backend credentials never enter this process or the Driver bundle.
function readKey(path) {
  if (!path) return undefined
  if (!isAbsolute(path) || !lstatSync(path).isFile() || (lstatSync(path).mode & 0o077) !== 0)
    throw new Error('Use a private, absolute Maps SDK key file with mode 0600.')
  const key = readFileSync(path, 'utf8').trim()
  if (!/^[a-zA-Z0-9_-]{30,100}$/.test(key)) throw new Error('Invalid Maps SDK key file.')
  return key
}

module.exports = (config) => {
  const androidGoogleMapsApiKey = readKey(process.env.WAYGON_MAPS_ANDROID)
  const iosGoogleMapsApiKey = readKey(process.env.WAYGON_MAPS_IOS)
  if (androidGoogleMapsApiKey && androidGoogleMapsApiKey === iosGoogleMapsApiKey)
    throw new Error('Use a separate restricted Maps SDK key for each platform.')
  return withMaps(config, { androidGoogleMapsApiKey, iosGoogleMapsApiKey })
}
