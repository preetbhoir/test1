
import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { hash } from 'bcryptjs';
import { and, eq, isNull } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';

async function readHidden(prompt: string): Promise<string> {
  stdout.write(prompt);

  if (!stdin.isTTY || !stdin.setRawMode) {
    throw new Error('Run this script directly in Windows Command Prompt.');
  }

  return new Promise((resolve, reject) => {
    let value = '';

    stdin.setRawMode(true);
    stdin.resume();

    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
    };

    const onData = (data: Buffer) => {
      for (const char of data.toString()) {
        if (char === '\u0003') {
          cleanup();
          reject(new Error('Setup cancelled.'));
          return;
        }

        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }

        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }

        if (char >= ' ' && char <= '~') {
          value += char;
        }
      }
    };

    stdin.on('data', onData);
  });
}

async function main() {
  const existingAdmins = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.role, 'admin'),
        eq(users.isActive, true),
        isNull(users.passwordHash),
        isNull(users.username)
      )
    );

  if (existingAdmins.length !== 1) {
    throw new Error(
      `Expected exactly one existing Admin without login credentials; found ${existingAdmins.length}. No changes made.`
    );
  }

  const admin = existingAdmins[0];

  const rl = createInterface({ input: stdin, output: stdout });

  const username = (await rl.question('Choose Admin username: '))
    .trim()
    .toLowerCase();

  rl.close();

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw new Error('Username must be 3–32 letters, numbers, dots, underscores or hyphens.');
  }

  const existingUsername = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);

  if (existingUsername.length > 0) {
    throw new Error('That username is already assigned. No changes made.');
  }

  const password = await readHidden('Choose Admin password (minimum 12 characters): ');

  if (password.length < 12 || password.length > 128) {
    throw new Error('Password must contain 12–128 characters.');
  }

  const confirmation = await readHidden('Re-enter Admin password: ');

  if (password !== confirmation) {
    throw new Error('Passwords do not match. No changes made.');
  }

  const passwordHash = await hash(password, 12);

  const updated = await db
    .update(users)
    .set({
      username,
      passwordHash,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(users.id, admin.id),
        isNull(users.username),
        isNull(users.passwordHash)
      )
    )
    .returning({ id: users.id });

  if (updated.length !== 1) {
    throw new Error('Admin account was not updated. Please investigate before retrying.');
  }

  console.log('SUCCESS: Existing Admin account is ready for username/password login.');
  console.log('The existing Admin account ID and other account details were preserved.');
}

main()
  .catch((error) => {
    console.error('Admin setup failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await createPool().end();
  });
