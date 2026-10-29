// Every DynamoDB key of the single table is built here, so each key format is spelled in exactly one place.
// This file has no imports on purpose: any handler can use it without pulling Zod or the AWS SDK into its bundle.

// Two names or titles are "the same" if this gives the same text. Used by the uniqueness guard items.
export const normalizeName = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

// Partition keys. Query calls use these directly.
export const userPk = (userId: string) => `USER#${userId}`;
export const orgPk = (orgId: string) => `ORG#${orgId}`;

// Sort-key prefixes for begins_with conditions inside an org partition or the GSI1 "a student's orgs" list.
export const MEMBER_PREFIX = "MEMBER#";
export const ROLE_PREFIX = "ROLE#";

// Full item keys (PK + SK).
export const userProfileKey = (userId: string) => ({ PK: userPk(userId), SK: "PROFILE" });
export const orgMetaKey = (orgId: string) => ({ PK: orgPk(orgId), SK: "META" });
export const memberKey = (orgId: string, userId: string) => ({ PK: orgPk(orgId), SK: `${MEMBER_PREFIX}${userId}` });
export const roleKey = (orgId: string, roleId: string) => ({ PK: orgPk(orgId), SK: `${ROLE_PREFIX}${roleId}` });

// Guard items exist only to enforce uniqueness (one role title per org, one org name overall).
export const titleKey = (orgId: string, title: string) => ({
  PK: orgPk(orgId),
  SK: `ROLETITLE#${normalizeName(title)}`,
});
export const orgNameKey = (name: string) => ({ PK: `ORGNAME#${normalizeName(name)}`, SK: "GUARD" });

// GSI1 attributes of a membership item: they list "a student's orgs" (USER#id / MEMBER#orgId).
export const memberGsi1 = (userId: string, orgId: string) => ({
  GSI1PK: userPk(userId),
  GSI1SK: `${MEMBER_PREFIX}${orgId}`,
});