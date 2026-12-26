// Firebase Messaging references this named resource from the merged Android manifest.
const { withDangerousMod } = require('expo/config-plugins')
const { mkdir, copyFile } = require('node:fs/promises')
const { join } = require('node:path')

module.exports = (config) =>
  withDangerousMod(config, [
    'android',
    async (mod) => {
      const res = join(mod.modRequest.platformProjectRoot, 'app/src/main/res/drawable')
      await mkdir(res, { recursive: true })
      await copyFile(
        join(mod.modRequest.projectRoot, 'assets/notification_icon.xml'),
        join(res, 'notification_icon.xml'),
      )
      return mod
    },
  ])
