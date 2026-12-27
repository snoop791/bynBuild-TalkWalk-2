import {
  bigserial,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/** Registered users. Passwords are stored as salted scrypt hashes only. */
export const users = pgTable("tw_users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Login sessions. Only the SHA-256 of the bearer token is stored. */
export const sessions = pgTable("tw_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
});

/** Rooms / channels. Private rooms require a passcode (stored as scrypt hash). */
export const rooms = pgTable("tw_rooms", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  isPrivate: boolean("is_private").notNull().default(false),
  passcodeHash: text("passcode_hash"),
  ownerId: integer("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Current room participants (presence). Rows with an old lastSeen are purged. */
export const members = pgTable(
  "tw_members",
  {
    roomId: integer("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at").notNull().defaultNow(),
    lastSeen: timestamp("last_seen").notNull().defaultNow(),
    muted: boolean("muted").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.userId] })],
);

/** Short-lived signalling messages (WebRTC offer/answer/ICE and PTT notifications). */
export const signals = pgTable(
  "tw_signals",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    roomId: integer("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    fromUserId: integer("from_user_id").notNull(),
    toUserId: integer("to_user_id"),
    type: text("type").notNull(),
    payload: text("payload").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("tw_signals_room_idx").on(t.roomId, t.id)],
);
