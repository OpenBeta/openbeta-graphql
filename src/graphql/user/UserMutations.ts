import muuid from 'uuid-mongodb'

import { DataSourcesType, ContextWithAuth } from '../../types.js'
import { UpdateProfileGQLInput, UserPublicProfile } from '../../db/UserTypes.js'

const UserMutations = {
  updateUser: async (_: any, { input }, { dataSources, user: authenticatedUser }: ContextWithAuth): Promise<UserPublicProfile | null> => {
    const { users }: DataSourcesType = dataSources

    if (authenticatedUser?.uuid == null) throw new Error('Missing user uuid')

    await users.createOrUpdateUserProfile(authenticatedUser.uuid, input as UpdateProfileGQLInput)
    return await users.getUserPublicProfileByUuid(muuid.from(input.userUuid))
  },

  updateUserProfile: async (_: any, { input }, { dataSources, user: authenticatedUser }: ContextWithAuth) => {
    const { users }: DataSourcesType = dataSources

    if (authenticatedUser?.uuid == null) throw new Error('Missing user uuid')

    return await users.createOrUpdateUserProfile(authenticatedUser.uuid, input as UpdateProfileGQLInput)
  }

}

export default UserMutations
