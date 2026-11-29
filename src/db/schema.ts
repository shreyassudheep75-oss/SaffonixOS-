import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workspaceBookmarks = pgTable('workspace_bookmarks', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  service: text('service').notNull(),
  resourceId: text('resource_id').notNull(),
  title: text('title').notNull(),
  url: text('url'),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workspacePreferences = pgTable('workspace_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  defaultService: text('default_service').default('drive').notNull(),
  dockOrder: text('dock_order'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  bookmarks: many(workspaceBookmarks),
  preferences: one(workspacePreferences),
}));

export const workspaceBookmarksRelations = relations(workspaceBookmarks, ({ one }) => ({
  user: one(users, {
    fields: [workspaceBookmarks.userId],
    references: [users.id],
  }),
}));

export const workspacePreferencesRelations = relations(workspacePreferences, ({ one }) => ({
  user: one(users, {
    fields: [workspacePreferences.userId],
    references: [users.id],
  }),
}));
