import { arrayRemove, arrayUnion, doc, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

export const blocklistRef = (uid: string) => doc(db, 'pixelMailBlocklists', uid);

export const normalizeBlockedAddress = (value: string) => {
  const match = value.trim().match(/<([^<>]+)>\s*$/);
  const address = (match ? match[1] : value).trim().toLowerCase();
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address) && address.length <= 254 ? address : '';
};

export async function addBlockedAddresses(uid: string, values: string[]) {
  const addresses = [...new Set(values.map(normalizeBlockedAddress).filter(Boolean))];
  if (!addresses.length) throw new Error('No hay direcciones válidas.');
  const ref = blocklistRef(uid);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    const stored = snapshot.data()?.addresses;
    const existing = Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
    if (new Set([...existing, ...addresses]).size > 500) throw new Error('La lista admite hasta 500 direcciones.');
    if (snapshot.exists()) transaction.update(ref, { addresses: arrayUnion(...addresses) });
    else transaction.set(ref, { addresses });
  });
}

export async function removeBlockedAddress(uid: string, address: string) {
  await updateDoc(blocklistRef(uid), { addresses: arrayRemove(address) });
}