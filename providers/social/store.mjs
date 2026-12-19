// Where a connection is kept: the OS keychain, or, when there is none, an
// encrypted file outside the project. One entry per network and OS user.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { conceal } from '../redact.mjs';

const SERVICE = 'shortforge';
// Windows Credential Manager takes at most 2560 bytes per secret.
const MAX_BYTES = 2560;

export async function systemKeyring(service = SERVICE) {
  const { Entry } = await import('@napi-rs/keyring');
  // On Linux, require the Secret Service: the kernel keyring forgets on reboot.
  const entry = (account) => new Entry(service, account, { linux: { store: 'secret-service' } });
  return {
    get: (account) => {
      const bytes = entry(account).getSecret();
      return bytes ? Buffer.from(bytes) : null;
    },
    set: (account, bytes) => entry(account).setSecret(bytes),
    delete: (account) => entry(account).deleteCredential(),
  };
}

export function tokenStore({ env = process.env, projectDir = '.', keyring = systemKeyring, warn = console.warn } = {}) {
  const home = resolve(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'));
  const file = join(home, 'connections.enc');
  const keyFile = join(home, 'connections.key');
  const off = env.SHORTFORGE_KEYCHAIN === 'off';
  // Which networks have an entry in the keychain (no secrets). It tells a locked
  // keychain apart from a computer that has none.
  const listFile = join(home, 'keychain.json');
  const listed = () => (existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []);
  const list = (network, present) => {
    const others = listed().filter((n) => n !== network);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(listFile, JSON.stringify(present ? [...others, network] : others), { mode: 0o600 });
  };

  const chain = async () => {
    if (off) throw new Error('SHORTFORGE_KEYCHAIN is off');
    return keyring();
  };
  const loud = (reason) => warn([
    '!!! WARNING: not using the OS keychain, but an encrypted file !!!',
    `    ${file}`,
    env.SHORTFORGE_PASSPHRASE
      ? '    It is encrypted with SHORTFORGE_PASSPHRASE.'
      : '    Its key sits next to it: anyone who can read your files can read your tokens. Set SHORTFORGE_PASSPHRASE to avoid that.',
    `    Reason: ${reason}`,
  ].join('\n'));

  function outsideProject() {
    const path = relative(resolve(projectDir), home);
    if (!path.startsWith('..') && !isAbsolute(path)) throw new Error('SHORTFORGE_HOME is inside the project: tokens must be kept outside it');
  }

  function key(salt, create = false) {
    if (env.SHORTFORGE_PASSPHRASE) return scryptSync(env.SHORTFORGE_PASSPHRASE, salt, 32);
    if (create && !existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
    return scryptSync(readFileSync(keyFile), salt, 32);
  }

  function readEntries() {
    if (!existsSync(file)) return {};
    try {
      const raw = readFileSync(file);
      const decipher = createDecipheriv('aes-256-gcm', key(raw.subarray(0, 16)), raw.subarray(16, 28), { authTagLength: 16 });
      decipher.setAuthTag(raw.subarray(28, 44));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(44)), decipher.final()]).toString('utf8'));
    } catch {
      throw new Error(`cannot decrypt ${file}: wrong or missing SHORTFORGE_PASSPHRASE, or a damaged file (delete it and connect again)`);
    }
  }

  function writeEntries(entries) {
    if (!Object.keys(entries).length) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(salt, true), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(entries)), cipher.final()]);
    writeFileSync(`${file}.tmp`, Buffer.concat([salt, iv, cipher.getAuthTag(), data]), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  const known = (record) => {
    if (record) conceal(record.refreshToken, record.clientSecret);
    return record;
  };

  return {
    async load(network) {
      // The file only holds what the keychain could not take, so it is newer.
      const stored = readEntries()[network];
      if (stored) {
        loud('this connection was saved while the keychain was unavailable');
        return known(stored);
      }
      try {
        const bytes = (await chain()).get(network);
        return bytes ? known(JSON.parse(bytes.toString('utf8'))) : null;
      } catch (error) {
        // "Not connected" here would let a second login hide the first token.
        if (!off && listed().includes(network)) throw new Error(`${network} is in the keychain, which cannot be read (${error.message}): unlock it and try again`);
        return null; // no keychain and nothing in the file
      }
    },

    /** Returns "keychain" or "file". */
    async save(network, record) {
      known(record);
      const bytes = Buffer.from(JSON.stringify(record));
      let reason;
      try {
        const system = await chain();
        if (bytes.length > MAX_BYTES) throw new Error(`the entry is over ${MAX_BYTES} bytes`);
        system.set(network, bytes);
        list(network, true);
        const entries = readEntries();
        if (entries[network]) {
          delete entries[network];
          writeEntries(entries);
        }
        return 'keychain';
      } catch (error) {
        reason = error.message;
      }
      outsideProject();
      if (!env.SHORTFORGE_PASSPHRASE && env.SHORTFORGE_ALLOW_PLAIN_FILE !== '1') {
        throw new Error('Cannot save this connection. Unlock the OS keychain, set SHORTFORGE_PASSPHRASE, or explicitly allow a key beside the file with SHORTFORGE_ALLOW_PLAIN_FILE=1.');
      }
      writeEntries({ ...readEntries(), [network]: record });
      loud(reason);
      return 'file';
    },

    async remove(network) {
      // The keychain first: if it fails, nothing is forgotten and it can be retried.
      if (!off) {
        try {
          const system = await chain();
          if (system.get(network)) system.delete(network);
          if (listed().includes(network)) list(network, false);
        } catch (error) {
          if (listed().includes(network)) throw new Error(`could not delete ${network} from the keychain: ${error.message}`);
        }
      }
      const entries = readEntries();
      if (entries[network]) {
        loud('removing a connection saved in the file');
        delete entries[network];
        writeEntries(entries);
      }
    },
  };
}
