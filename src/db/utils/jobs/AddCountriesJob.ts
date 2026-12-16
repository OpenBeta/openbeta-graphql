import { createRequire } from 'node:module'

import { connectDB, gracefulExit } from '../../index.js'
import MutableAreaDataSource from '../../../model/MutableAreaDataSource.js'
import { logger } from '../../../logger.js'

const loadJson = createRequire(import.meta.url)
const enJson = loadJson('i18n-iso-countries/langs/en.json')

const onConnected = async (): Promise<void> => {
  logger.info('Adding all countries (except USA)')
  logger.info('For USA run: `yarn seed-usa`')
  await insertAllCountries()
  await gracefulExit()
}

const insertAllCountries = async (): Promise<void> => {
  const areaDS = MutableAreaDataSource.getInstance()
  await Promise.all(
    Object.keys(enJson.countries).map(async code => {
      if (code === 'US') return null
      return await areaDS.addCountry(code)
    })
  )
}

void connectDB(onConnected)
