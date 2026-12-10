/**
 * @schemaloom/contracts — shared transport vocabulary: zod schemas, DTO types,
 * permission enums.
 *
 * C10: depends on `schema-model` (domain) and zod. Nothing depends on this
 * except the two apps, so an HTTP concern added here can never leak into
 * `engine-sdk`'s closure.
 *
 * Phase 1 build order: step 3 is the permission vocabulary below. Request and
 * response schemas arrive with the routes that need them (steps 8-14).
 */
export {
  BUILT_IN_ROLES,
  BUILT_IN_ROLE_ORDER,
  BUILTIN_ROLE_IDS,
  ORG_ROLES,
  PERMISSION_ATOMS,
  PRINCIPAL_TYPES,
  RESOURCE_TYPES,
  RESTRICTED_FIELD_MODES,
  closeAtoms,
  normalizeRoleAtoms,
  orgRoleSchema,
  permissionAtomSchema,
  principalTypeSchema,
  resourceTypeSchema,
  restrictedFieldModeSchema,
  type AtomSet,
  type BuiltInResourceRole,
  type OrgRole,
  type PermissionAtom,
  type PrincipalType,
  type ResourceType,
  type RestrictedFieldMode,
} from './permissions.js';

export {
  COMMENT_TARGET_TYPES,
  NOTIFICATION_TYPES,
  commentTargetTypeSchema,
  notificationPrefsInputSchema,
  notificationPrefsPatchSchema,
  notificationPrefsStoredSchema,
  notificationTypeSchema,
  type CommentTargetType,
  type NotificationPrefs,
  type NotificationPrefsPatch,
  type NotificationType,
} from './notifications.js';

export {
  applyProjectSettingsPatch,
  projectSettingsInputSchema,
  projectSettingsPatchSchema,
  projectSettingsStoredSchema,
  type ProjectSettings,
  type ProjectSettingsPatch,
} from './project-settings.js';

export {
  DOC_TARGET_TYPES,
  docTargetTypeSchema,
  richTextSchema,
  structuredDocSchema,
  type DocTargetType,
  type FieldDocFacts,
  type StructuredDoc,
} from './docs.js';

/**
 * Re-exported from `schema-model`, which owns it (C10 forbids the reverse
 * dependency). The API layer imports it from here so there is one import site
 * for transport-adjacent constants.
 */
export { MAX_FIELD_DEPTH } from '@schemaloom/schema-model';

/**
 * Demo/e2e fixture ids. Exported from the shared package so `apps/api/prisma/seed.ts`
 * and the e2e suite cannot drift — see the file header for why every id is opaque.
 */
export { DEMO_PASSWORD, HIDDEN_FROM_FREELANCER, SEED, SEED_EMAILS } from './fixtures.js';

export { aiMessageMetaSchema, selectionSchema, type AiMessageMeta, type Selection } from './ai.js';

export {
  AI_PROVIDER_IDS,
  applyOrgSettingsPatch,
  orgSettingsInputSchema,
  orgSettingsPatchSchema,
  readOrgSettings,
  type OrgSettings,
  type OrgSettingsPatch,
} from './org-settings.js';

export {
  APPEARANCE_MODES,
  APPEARANCE_THEME_IDS,
  APPEARANCE_THEMES,
  DEFAULT_APPEARANCE,
  appearanceInputSchema,
  isAppearanceVariant,
  readAppearance,
  type Appearance,
  type AppearanceMode,
  type AppearanceTheme,
  WIRE_STYLES,
  type WireStyle,
} from './appearance.js';
