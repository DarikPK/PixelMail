import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, List, ListItem, Paper, TextField, Typography } from '@mui/material';
import BlockIcon from '@mui/icons-material/Block';
import CloseIcon from '@mui/icons-material/Close';
import { onSnapshot } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { addBlockedAddresses, blocklistRef, normalizeBlockedAddress, removeBlockedAddress } from '../utils/blacklist';

export default function ListaNegra() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [state, setState] = useState<{ uid: string; addresses: string[] } | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setState(null); setError(''); setInput('');
    if (!uid) return;
    return onSnapshot(blocklistRef(uid), snapshot => {
      const raw = snapshot.data()?.addresses;
      setState({ uid, addresses: Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string').sort() : [] });
    }, () => setError('No se pudo cargar la lista negra.'));
  }, [uid]);
  const ready = !!uid && state?.uid === uid;
  const addresses = ready ? state?.addresses || [] : [];
  const add = async () => {
    if (!uid || !ready || busy) return;
    const address = normalizeBlockedAddress(input);
    if (!address) { setError('Escribe una dirección de correo completa.'); return; }
    setBusy(true); setError('');
    try { await addBlockedAddresses(uid, [address]); setInput(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo bloquear.'); }
    finally { setBusy(false); }
  };
  const remove = async (address: string) => {
    if (!uid || !ready || busy || !window.confirm(`¿Desbloquear ${address}?`)) return;
    setBusy(true); setError('');
    try { await removeBlockedAddress(uid, address); }
    catch { setError('No se pudo desbloquear la dirección.'); }
    finally { setBusy(false); }
  };
  return <Box sx={{ width: '100%', maxWidth: 800, mx: 'auto' }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}><BlockIcon color="error" /><Typography variant="h5" sx={{ fontWeight: 800 }}>Lista negra</Typography></Box>
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Los nuevos mensajes de estas direcciones se descartan al recibirlos en Pixel Mail. No se bloquea el dominio completo.</Typography>
      <Box component="form" onSubmit={e => { e.preventDefault(); void add(); }} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <TextField size="small" value={input} onChange={e => setInput(e.target.value)} label="Dirección del remitente" placeholder="correo@ejemplo.com" disabled={!ready || busy} sx={{ flex: '1 1 220px' }} />
        <Button type="submit" color="error" variant="contained" disabled={!ready || busy || !input.trim()}>Bloquear</Button>
      </Box>
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      {!ready && !error && <CircularProgress size={22} sx={{ mt: 2 }} />}
      {ready && <><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>{addresses.length} de 500 direcciones</Typography>
      {!addresses.length && <Typography variant="body2" sx={{ py: 2 }}>Todavía no hay bloqueos personalizados.</Typography>}
      <List disablePadding>{addresses.map(address => <ListItem key={address} divider disableGutters sx={{ gap: 1 }}>
        <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{address}</Typography>
        <IconButton size="small" disabled={busy} title="Desbloquear" aria-label={`Desbloquear ${address}`} onClick={() => void remove(address)}><CloseIcon fontSize="small" /></IconButton>
      </ListItem>)}</List></>}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>Los bloqueos fijos anteriores del antispam siguen activos por separado.</Typography>
    </Paper>
  </Box>;
}