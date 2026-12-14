import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, List, ListItemButton, Paper, TextField, Typography } from '@mui/material';
import { LockOutlined, LockOpen, ArrowBack, Visibility, VisibilityOff } from '@mui/icons-material';
import { useAuth } from '../contexts/AuthContext';
import { useEmails } from '../contexts/EmailContext';
import { usePrivateFolder } from '../contexts/PrivateFolderContext';
import EmailViewer from '../components/EmailViewer';

const noop = () => {};
const FIVE_MINUTES = 5 * 60 * 1000;

export default function Privado() {
  const { user } = useAuth();
  const { privateEmails, loading } = useEmails();
  const { ready, error: configError, configured, version, verify, savePassword, move } = usePrivateFolder();
  const sessionVersion = `${user?.uid || ''}:${version}`;
  const [unlockedFor, setUnlockedFor] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState(0);
  const generation = useRef(0);
  const unlocked = ready && configured && unlockedFor === sessionVersion;
  const selectedEmail = privateEmails.find(email => email.id === selected);

  const lock = () => {
    generation.current++;
    setUnlockedFor(''); setSelected(null); setChanging(false);
    setPassword(''); setConfirm(''); setVisible(false);
    setError(''); setNotice(''); setRetryAt(0);
  };

  useEffect(() => {
    lock();
    // A change of account or verifier invalidates the local unlock.
  }, [sessionVersion, ready]);

  useEffect(() => {
    let timer: number | undefined;
    const reset = () => {
      if (!unlocked) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, FIVE_MINUTES);
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') lock(); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;
    for (const event of events) window.addEventListener(event, reset, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', lock);
    reset();
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, reset, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', lock);
    };
  }, [unlocked]);

  useEffect(() => () => { generation.current++; }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !ready || Date.now() < retryAt) return;
    setError(''); setNotice('');
    const attempt = generation.current;
    setBusy(true);
    try {
      if (!configured || changing) {
        if (changing && !unlocked) throw new Error('Desbloquea la carpeta primero.');
        if (password !== confirm) throw new Error('Las contraseñas no coinciden.');
        await savePassword(password, changing ? version : '');
        lock();
        setNotice('Contraseña guardada. Introduce la nueva contraseña para ingresar.');
      } else {
        const valid = await verify(password);
        if (attempt !== generation.current || document.visibilityState === 'hidden') return;
        if (!valid) {
          setRetryAt(Date.now() + 3000);
          throw new Error('Contraseña incorrecta. Intenta de nuevo en 3 segundos.');
        }
        setUnlockedFor(sessionVersion); setPassword(''); setConfirm(''); setVisible(false);
      }
    } catch (err) {
      if (attempt === generation.current) setError((err as Error).message || 'No se pudo completar la operación.');
    } finally { setBusy(false); }
  };

  const restore = async (id: string) => {
    if (!unlocked || busy || !window.confirm('¿Retirar este correo de Privado y devolverlo a su ubicación anterior?')) return;
    setBusy(true); setError('');
    try { await move([id], false, version); setSelected(null); }
    catch (err) { setError((err as Error).message || 'No se pudo retirar el correo.'); }
    finally { setBusy(false); }
  };

  if (!ready) return <Box sx={{ p: 3 }}>{configError ? <Alert severity="error">{configError}</Alert> : <CircularProgress size={24} />}</Box>;

  if (!unlocked || changing) {
    const setup = !configured || changing;
    return <Paper variant="outlined" sx={{ p: { xs: 2, sm: 4 }, mx: 'auto', maxWidth: 460, borderRadius: 3, mt: 3 }}>
      <Box sx={{ textAlign: 'center', mb: 2 }}>
        <LockOutlined sx={{ fontSize: 46, color: 'primary.main' }} />
        <Typography variant="h5" sx={{ fontWeight: 800, mt: 1 }}>{changing ? 'Cambiar contraseña' : setup ? 'Configurar Privado' : 'Carpeta protegida'}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{setup ? 'Crea una contraseña independiente para la carpeta.' : 'Introduce tu contraseña para ingresar.'}</Typography>
      </Box>
      {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center' }}>
          <TextField autoFocus fullWidth label={setup ? 'Nueva contraseña' : 'Contraseña'} type={visible ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} required disabled={busy} />
          <IconButton aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setVisible(!visible)}>{visible ? <VisibilityOff /> : <Visibility />}</IconButton>
        </Box>
        {setup && <TextField fullWidth label="Confirmar contraseña" type="password" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} required disabled={busy} />}
        <Button type="submit" variant="contained" disabled={busy || !password || (setup && !confirm)} startIcon={<LockOpen />}>{busy ? 'Verificando...' : setup ? 'Guardar contraseña' : 'Desbloquear'}</Button>
        {changing && <Button onClick={lock}>Cancelar y bloquear</Button>}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>Bloqueo visual. No cifra el contenido ni sustituye la seguridad del servidor.</Typography>
    </Paper>;
  }

  return <Box sx={{ minWidth: 0 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
      <LockOpen color="primary" />
      <Typography variant="h5" sx={{ fontWeight: 800, flex: 1 }}>Privado</Typography>
      <Button size="small" onClick={() => { setChanging(true); setPassword(''); setConfirm(''); setSelected(null); setError(''); }}>Cambiar contraseña</Button>
      <Button size="small" variant="outlined" startIcon={<LockOutlined />} onClick={lock}>Bloquear</Button>
    </Box>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {selectedEmail ? <>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        <Button startIcon={<ArrowBack />} onClick={() => setSelected(null)}>Volver a Privado</Button>
        <Button variant="outlined" disabled={busy} onClick={() => void restore(selectedEmail.id)}>Retirar de Privado</Button>
      </Box>
      <EmailViewer key={selectedEmail.id} email={selectedEmail} privateMode onBack={noop} onToggleRead={noop} onToggleStar={noop} onToggleArchive={noop} onToggleDelete={noop} onDeleteForever={noop} onDownloadAttachment={() => setError('No se pudo descargar el adjunto.')} />
    </> : <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
      {loading && <Box sx={{ p: 2 }}><CircularProgress size={20} /></Box>}
      {!privateEmails.length && !loading && <Typography color="text.secondary" sx={{ p: 3, textAlign: 'center' }}>No hay correos privados cargados. Selecciona un correo en Recibidos o Enviados y pulsa Privado.</Typography>}
      <List disablePadding>{privateEmails.map(email => <ListItemButton key={email.id} divider onClick={() => setSelected(email.id)} sx={{ gap: 1.5, py: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{email.direction === 'inbound' ? email.fromName || email.fromEmail || email.from : `Para: ${email.to.join(', ')}`}</Typography>
          <Typography noWrap sx={{ fontWeight: 700 }}>{email.subject || '(Sin asunto)'}</Typography>
        </Box>
        <Typography variant="caption" color="text.secondary">{email.receivedAt.toLocaleDateString('es-PE')}</Typography>
      </ListItemButton>)}</List>
    </Paper>}
  </Box>;
}