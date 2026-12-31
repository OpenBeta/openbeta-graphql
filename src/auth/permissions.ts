import { GraphQLError } from 'graphql'
import { allow, and, or, shield } from 'graphql-shield'
import { isAuthenticated, isEditor, isMediaOwner, isOwner, isTickInputOwner, isTickOwner, isUserAdmin, isValidEmail } from './rules.js'

const permissions = shield({
  Query: {
    '*': allow
  },
  Mutation: {
    addOrganization: isUserAdmin,
    updateOrganization: isUserAdmin,
    deleteOrganization: isUserAdmin,
    setDestinationFlag: isEditor,
    removeArea: isEditor,
    addArea: isEditor,
    updateArea: isEditor,
    updateAreasSortingOrder: isEditor,
    updateClimb: isEditor,
    updateClimbs: isEditor,
    deleteClimbs: isEditor,
    bulkImportAreas: isEditor,
    addTick: isTickInputOwner,
    deleteTick: isTickOwner,
    deleteAllTicks: isTickInputOwner,
    importTicks: isTickInputOwner,
    editTick: and(isTickOwner, isTickInputOwner),
    rateClimb: isAuthenticated,
    removeClimbRating: isAuthenticated,
    importClimbRatings: isAuthenticated,
    updateUser: and(isOwner, isValidEmail),
    updateUserProfile: and(isOwner, isValidEmail),
    addEntityTag: or(isMediaOwner, isUserAdmin),
    removeEntityTag: or(isMediaOwner, isUserAdmin),
    addMediaObjects: or(isOwner),
    updateMediaObject: or(isMediaOwner, isUserAdmin),
    deleteMediaObject: or(isMediaOwner, isUserAdmin)
  }
},
{
  allowExternalErrors: true,
  fallbackRule: allow,
  fallbackError: new GraphQLError('Not Authorised!', {
    extensions: {
      code: 'FORBIDDEN',
      http: { status: 401 }
    }
  })
})

export default permissions
