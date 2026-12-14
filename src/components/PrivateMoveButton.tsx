import { useState } from 'react';
import { Button } from '@mui/material';
import LockOutlined from '@mui/icons-material/LockOutlined';
import { useEmails } from '../contexts/EmailContext';
import { usePrivateFolder } from '../contexts/PrivateFolderContext';

export default function PrivateMoveButton() {
  const { emails, selectedEmailIds, setSelectedEmailIds } = useEmails();
  const { ready, configured, move } = usePrivateFolder();
  const [busy, setBusy] = useState(false);
  const selected = new Set(selectedEmailIds);
  const eligible = emails.filter(email => selected.has(email.id) && !email.deleted).map(email => email.id);
  const handleMove = async () => {
    if (!configured) { alert('Entra a Privado y configura tu contraseña primero.'); return; }
    if (busy || !eligible.length) return;
    if (!window.confirm(`¿Mover ${eligible.length} correo(s) a Privado?`)) return;
    setBusy(true);
    try {
      await move(eligible, true);
      setSelectedEmailIds(previous => previous.filter(id => !eligible.includes(id)));
    } catch (error) { alert((error as Error).message || 'No se pudieron mover los correos.'); }
    finally { setBusy(false); }
  };
  return <Button type="button" size="small" variant="outlined" startIcon={<LockOutlined sx={{ fontSize: 14 }} />} disabled={busy || !ready || !eligible.length} onClick={() => void handleMove()} sx={{ fontSize: '10.5px', textTransform: 'none', color: 'text.secondary', whiteSpace: 'nowrap' }}>Privado</Button>;
}