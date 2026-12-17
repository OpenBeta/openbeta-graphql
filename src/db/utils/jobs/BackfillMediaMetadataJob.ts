import { connectDB, gracefulExit } from '../../index.js'
import MutableMediaDataSource from '../../../model/MutableMediaDataSource.js'
import { logger } from '../../../logger.js'

/**
 * Re-read metadata from the uploaded files for media objects stored with missing or zero size or dimensions.
 */
const onConnected = async (): Promise<void> => {
  logger.info('Backfilling media metadata')
  const { updated, failed } = await MutableMediaDataSource.getInstance().backfillMissingMetadata()
  logger.info({ updated, failed: failed.length }, 'Finished backfilling media metadata')
  if (failed.length > 0) {
    logger.warn({ failed }, 'Could not read media files')
  }
  await gracefulExit()
}

void connectDB(onConnected)
