import { useState } from 'react';
import { Button } from '@mui/material';
import BlockIcon from '@mui/icons-material/Block';
import { useAuth } from '../contexts/AuthContext';
import { useEmails } from '../contexts/EmailContext';
import { db } from '../config/firebase';
import { doc, writeBatch } from 'firebase/firestore';
import { addBlockedAddresses, normalizeBlockedAddress } from '../utils/blacklist';

export default function BlockSenderButton() {
  const { user } = useAuth();
  const { emails, selectedEmailIds, setSelectedEmailIds } = useEmails();
  const [busy, setBusy] = useState(false);
  const selected = emails.filter(email => selectedEmailIds.includes(email.id));
  const sender = (email: (typeof emails)[number]) => normalizeBlockedAddress(email.fromEmail || email.from || '');
  const eligible = selected.length > 0 && selected.length === selectedEmailIds.length && selected.every(email => email.direction === 'inbound' && !email.deleted && !!sender(email));
  const addresses = [...new Set(selected.map(sender).filter(Boolean))];

  const block = async () => {
    if (!user || !eligible || busy) return;
    if (!window.confirm(`¿Bloquear futuros mensajes de estas direcciones?\n\n${addresses.join('\n')}`)) return;
    setBusy(true);
    try {
      await addBlockedAddresses(user.uid, addresses);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo guardar el bloqueo.');
      setBusy(false);
      return;
    }
    try {
      const matching = emails.filter(email => email.direction === 'inbound' && !email.deleted && addresses.includes(sender(email)));
      if (matching.length && window.confirm(`Remitente(s) bloqueado(s). ¿Mover a la papelera los ${matching.length} correos normales coincidentes ya cargados? No se tocará Privado.`)) {
        for (let i = 0; i < matching.length; i += 200) {
          const batch = writeBatch(db);
          for (const email of matching.slice(i, i + 200)) {
            batch.update(doc(db, 'emails', email.id), { deleted: true, deletedAt: new Date(), previousFolder: email.archived ? 'archived' : email.folderId || 'inbox' });
          }
          await batch.commit();
        }
        alert('Bloqueo guardado. Correos movidos a la papelera. Actualiza la bandeja si aún aparecen mensajes antiguos.');
      }
      setSelectedEmailIds([]);
    } catch {
      alert('El bloqueo se guardó, pero el traslado a papelera no se completó.');
    } finally {
      setBusy(false);
    }
  };

  if (!eligible) return null;
  return <Button type="button" size="small" variant="outlined" color="error" disabled={busy || !user} startIcon={<BlockIcon sx={{ fontSize: 14 }} />} onClick={() => void block()} sx={{ textTransform: 'none', fontSize: '10.5px', whiteSpace: 'nowrap' }}>Bloquear</Button>;
}