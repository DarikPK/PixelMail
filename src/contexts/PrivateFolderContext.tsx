import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from './AuthContext';

type Vault = { salt: string; hash: string; ids: string[] };
type State = { uid: string; ready: boolean; vault: Vault | null; error: string };
const EMPTY: State = { uid: '', ready: false, vault: null, error: '' };
const MAX_IDS = 2000;
const refFor = (uid: string) => doc(db, 'users', uid);
const hex = (value: Uint8Array) => Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
const decodeHex = (value: string) => Uint8Array.from(value.match(/.{2}/g) || [], byte => parseInt(byte, 16));

function readVault(value: unknown): Vault {
  const data = value as Partial<Vault> | undefined;
  if (!data || typeof data.salt !== 'string' || !/^[a-f0-9]{32}$/.test(data.salt) ||
    typeof data.hash !== 'string' || !/^[a-f0-9]{64}$/.test(data.hash) || !Array.isArray(data.ids) ||
    !data.ids.every(id => typeof id === 'string')) {
    throw new Error('La configuración de Privado no es válida. No se mostrarán correos hasta resolverlo.');
  }
  return { salt: data.salt, hash: data.hash, ids: [...new Set(data.ids)] };
}

async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: decodeHex(salt), iterations: 600000, hash: 'SHA-256' }, key, 256);
  return hex(new Uint8Array(bits));
}

interface PrivateFolderAPI {
  ready: boolean;
  error: string;
  configured: boolean;
  version: string;
  ids: ReadonlySet<string>;
  verify: (password: string) => Promise<boolean>;
  savePassword: (password: string, expectedVersion?: string) => Promise<void>;
  move: (ids: string[], intoPrivate: boolean, expectedVersion?: string) => Promise<void>;
}
const Context = createContext<PrivateFolderAPI | null>(null);

export function PrivateFolderProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid || '';
  const [state, setState] = useState<State>(EMPTY);
  useEffect(() => {
    if (!uid) { setState(EMPTY); return; }
    setState({ ...EMPTY, uid });
    return onSnapshot(refFor(uid), { includeMetadataChanges: true }, snapshot => {
      // On a fresh offline install an absent cached document proves nothing.
      if (snapshot.metadata.fromCache && !snapshot.exists()) return;
      try {
        const value = snapshot.data()?.privateFolder;
        const nextVault = value === undefined ? null : readVault(value);
        setState(previous => {
          if (previous.uid === uid && previous.ready && !previous.error &&
            JSON.stringify(previous.vault) === JSON.stringify(nextVault)) return previous;
          return { uid, ready: true, vault: nextVault, error: '' };
        });
      } catch (error) {
        setState({ uid, ready: false, vault: null, error: String((error as Error).message || error) });
      }
    }, () => setState({ uid, ready: false, vault: null, error: 'No se pudo cargar la configuración de Privado. Recarga la aplicación.' }));
  }, [uid]);

  const ready = Boolean(uid && state.uid === uid && state.ready);
  const vault = ready ? state.vault : null;
  const ids = useMemo(() => new Set(vault?.ids || []), [vault]);
  const version = vault ? `${vault.salt}:${vault.hash}` : '';

  const verify = async (password: string) => Boolean(vault && (await derive(password, vault.salt)) === vault.hash);

  const savePassword = async (password: string, expectedVersion = '') => {
    if (!uid || !ready) throw new Error('La configuración aún no está disponible.');
    if (password.length < 6 || password.length > 128) throw new Error('Usa entre 6 y 128 caracteres.');
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await derive(password, salt);
    await runTransaction(db, async tx => {
      const ref = refFor(uid);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('La cuenta todavía no está inicializada. Vuelve a intentarlo.');
      const data = snap.data()?.privateFolder;
      const previous = data === undefined ? null : readVault(data);
      const currentVersion = previous ? `${previous.salt}:${previous.hash}` : '';
      if (currentVersion !== expectedVersion) throw new Error('La contraseña cambió. Vuelve a abrir Privado.');
      tx.update(ref, { privateFolder: { salt, hash, ids: previous?.ids || [], schemaVersion: 1 } });
    });
  };

  const move = async (values: string[], intoPrivate: boolean, expectedVersion = '') => {
    if (!uid || !ready || !vault) throw new Error('Configura primero la contraseña en Privado.');
    const clean = [...new Set(values.filter(Boolean))];
    if (!clean.length) return;
    await runTransaction(db, async tx => {
      const ref = refFor(uid);
      const snapshot = await tx.get(ref);
      if (!snapshot.exists()) throw new Error('Privado no está configurado.');
      const current = readVault(snapshot.data()?.privateFolder);
      if (!intoPrivate && `${current.salt}:${current.hash}` !== expectedVersion) {
        throw new Error('La contraseña cambió. Desbloquea de nuevo.');
      }
      const next = new Set(current.ids);
      for (const id of clean) { if (intoPrivate) next.add(id); else next.delete(id); }
      if (next.size > MAX_IDS) throw new Error(`Privado admite hasta ${MAX_IDS} correos en esta versión.`);
      tx.update(ref, { 'privateFolder.ids': [...next] });
    });
  };

  return <Context.Provider value={{ ready, error: state.uid === uid ? state.error : '', configured: Boolean(vault), version, ids, verify, savePassword, move }}>{children}</Context.Provider>;
}

export function usePrivateFolder() {
  const value = useContext(Context);
  if (!value) throw new Error('PrivateFolderProvider no disponible');
  return value;
}