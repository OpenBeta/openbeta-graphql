import muid from 'uuid-mongodb'
import mongoose from 'mongoose'
import { GQLContext } from '../../types.js'
import { EntityTag, EntityTagDeleteGQLInput, AddEntityTagGQLInput, MediaObject, UploadedMediaObjectGQLInput, DeleteMediaGQLInput, UpdateMediaGQLInput } from '../../db/MediaObjectTypes.js'

const MediaMutations = {
  addMediaObjects: async (_: any, args, { dataSources }: GQLContext): Promise<MediaObject[]> => {
    const { media } = dataSources
    const { input }: { input: UploadedMediaObjectGQLInput[] } = args
    return await media.addUploadedMediaObjects(input)
  },

  updateMediaObject: async (_: any, args, { dataSources }: GQLContext): Promise<MediaObject> => {
    const { media } = dataSources
    const { input }: { input: UpdateMediaGQLInput } = args
    const { mediaId, description } = input
    return await media.updateMediaObject({
      mediaId: new mongoose.Types.ObjectId(mediaId),
      description
    })
  },

  deleteMediaObject: async (_: any, args, { dataSources }: GQLContext): Promise<boolean> => {
    const { media } = dataSources
    const { input }: { input: DeleteMediaGQLInput } = args
    return await media.deleteMediaObject(new mongoose.Types.ObjectId(input.mediaId))
  },

  addEntityTag: async (_: any, args, { dataSources }: GQLContext): Promise<EntityTag> => {
    const { media } = dataSources
    const { input }: { input: AddEntityTagGQLInput } = args
    const { mediaId, entityId, entityType, topoData } = input
    return await media.upsertEntityTag({
      mediaId: new mongoose.Types.ObjectId(mediaId),
      entityUuid: muid.from(entityId),
      entityType,
      topoData
    })
  },

  removeEntityTag: async (_: any, args, { dataSources }: GQLContext): Promise<boolean> => {
    const { media } = dataSources
    const { input }: { input: EntityTagDeleteGQLInput } = args
    const { mediaId, tagId } = input
    return await media.removeEntityTag({
      mediaId: new mongoose.Types.ObjectId(mediaId),
      tagId: new mongoose.Types.ObjectId(tagId)
    })
  }

  // updateTopoData: async (_: any, args, { dataSources }: Context): Promise<EntityTag> => {
  //   const { media } = dataSources
  //   const { input }: { input: AddEntityTagGQLInput } = args
  //   const { mediaId, entityId, entityType
}

export default MediaMutations
