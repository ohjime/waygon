const { lstatSync, readFileSync } = require('node:fs')
const { isAbsolute } = require('node:path')
const { default: withMaps } = require('react-native-maps/app.plugin')

module.exports = (config) => {
  const path = process.env.WAYGON_MAPS_ANDROID
  const file = path && isAbsolute(path) && lstatSync(path)
  if (!file || !file.isFile() || (file.mode & 0o777) !== 0o600)
    throw new Error('Use a private, absolute Android Maps SDK key file with mode 0600.')
  const key = readFileSync(path, 'utf8').trim()
  if (!/^[a-zA-Z0-9_-]{30,100}$/.test(key)) throw new Error('Invalid Android Maps SDK key file.')
  return withMaps(config, { androidGoogleMapsApiKey: key })
}
