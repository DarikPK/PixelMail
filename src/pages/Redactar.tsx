import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Box,
  Typography,
  TextField,
  Paper,
  Button,
  Switch,
  Chip,
  Popper,
  FormControlLabel,
  Alert,
  Snackbar,
  CircularProgress,
  Tabs,
  Tab,
  Divider,
  Menu,
  MenuItem,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions
} from '@mui/material';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../config/firebase';
import {
  doc,
  collection,
  query,
  where,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  runTransaction,
  updateDoc,
  arrayUnion,
  arrayRemove
} from 'firebase/firestore';
import { useEmails } from '../contexts/EmailContext';
import { useSignatures } from '../contexts/SignatureContext';
import { useToast } from '../contexts/ToastContext';
import Editor from '../components/Editor';
import AttachmentManager from '../components/AttachmentManager';
import type { AttachmentItem } from '../components/AttachmentManager';
import { Send as SendIcon, OpenInNew as OpenIcon, WhatsApp as WhatsAppIcon } from '@mui/icons-material';
import type { Signature } from '../contexts/SignatureContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { applyScaleToHTML } from '../utils/signatureScaler';
import { usePwaUpdate } from '../contexts/PwaUpdateContext';

const getExtensionFromMime = (mime: string): string => {
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('webp')) return 'webp';
  return 'png'; // default fallback
};

const dataURLtoFile = (dataurl: string, filename: string): File => {
  const arr = dataurl.split(',');
  const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/png';
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
};

// Helpers para manipulación de firma en HTML
const removeSignatureFromHTML = (html: string): string => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const sigDiv = doc.querySelector('[data-pixel-signature="true"]');
  if (sigDiv) {
    sigDiv.remove();
  }
  return doc.body.innerHTML;
};

const setOrReplaceSignatureInHTML = (html: string, signatureId: string, signatureHtml: string): string => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const sigDiv = doc.querySelector('[data-pixel-signature="true"]');

  const newSigHTML = `<div data-pixel-signature="true" data-signature-id="${signatureId}" contenteditable="false" style="user-select: none; border: 1px dashed rgba(16, 185, 129, 0.3); padding: 8px; margin: 10px 0; border-radius: 4px; pointer-events: none;">${signatureHtml}</div>`;

  if (sigDiv) {
    sigDiv.outerHTML = newSigHTML;
  } else {
    // Buscar si hay quote/blockquote para colocarla ANTES del blockquote
    const quote = doc.querySelector('blockquote');
    if (quote) {
      const wrapper = doc.createElement('div');
      wrapper.innerHTML = newSigHTML;
      quote.parentNode?.insertBefore(wrapper, quote);
    } else {
      // Si no, colocar al final
      doc.body.innerHTML = doc.body.innerHTML + '<br><br>' + newSigHTML;
    }
  }

  return doc.body.innerHTML;
};

const logHTMLStructure = (html: string, phase: string) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const tables = doc.querySelectorAll('table');
  const tds = doc.querySelectorAll('td');

  console.log(`[HTML DIAGNOSTIC - ${phase}]`);
  console.log("Ancho de la tabla principal:", tables[0]?.getAttribute('width') || 'Sin width');
  console.log("Cantidad de tablas:", tables.length);
  console.log("Cantidad de td:", tds.length);

  tds.forEach((td, idx) => {
    console.log(`td #${idx + 1}: width attribute = "${td.getAttribute('width')}", style = "${td.getAttribute('style')}"`);
  });

  console.log(`Peso del HTML (${phase}):`, new Blob([html]).size, "bytes");
};

const cleanHTMLOfEmptyBRs = (html: string): string => {
  if (!html) return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Encontrar y remover <br> que estén directamente dentro de table, tbody, tr
  const tableParents = doc.querySelectorAll('table, tbody, tr');
  tableParents.forEach((parent) => {
    const children = Array.from(parent.childNodes);
    children.forEach((child) => {
      if (child.nodeName.toLowerCase() === 'br') {
        child.remove();
      }
    });
  });

  return doc.body.innerHTML;
};

// PIXEL_RECIPIENT_CHIPS_V1

const isValidRecipient = (address: string) =>
  /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address);

const uniqueRecipients = (addresses: string[]) =>
  addresses.filter((address, index, all) =>
    all.findIndex(
      (other) => other.toLowerCase() === address.toLowerCase()
    ) === index
  );

const parseRecipientList = (value: string) => {
  const items = uniqueRecipients(
    value
      .split(/[,;\r\n]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const match = part.match(/<([^<>]+)>\s*$/);
        return match ? match[1].trim() : part;
      })
  );

  return {
    items,
    invalid: items.filter(
      (address) => !isValidRecipient(address)
    )
  };
};

interface RecipientFieldProps {
  label: string;
  name: string;
  value: string;
  draft: string;
  setValue: React.Dispatch<React.SetStateAction<string>>;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  compact: boolean;
  suggestions: string[];
  excludedRecipients: string[];
  onDeleteSuggestion: (address: string) => Promise<void>;
  disabled: boolean;
}

const RecipientField = ({
  label,
  name,
  value,
  draft,
  setValue,
  setDraft,
  compact,
  suggestions,
  excludedRecipients,
  onDeleteSuggestion,
  disabled
}: RecipientFieldProps) => {

  const [attempted, setAttempted] = useState(false);
  // PIXEL_RECIPIENT_SUGGESTIONS_V1
  // PIXEL_RECIPIENT_SUGGESTIONS_V2
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);

  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const matches = useMemo(() => {
    const excluded = new Set(
      excludedRecipients.map((address) => address.toLowerCase())
    );

    const search = draft.trim().toLowerCase();

    if (search.length < 2) return [];

    return suggestions
      .filter((address) =>
        !excluded.has(address.toLowerCase()) &&
        address.toLowerCase().includes(search)
      )
      .sort((a, b) =>
        Number(b.toLowerCase().startsWith(search)) -
        Number(a.toLowerCase().startsWith(search))
      )
      .slice(0, 4);

  }, [suggestions, excludedRecipients, draft]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [draft]);

  const selectSuggestion = (address: string) => {
    setValue((previous) =>
      uniqueRecipients([
        ...parseRecipientList(previous).items,
        address
      ]).join(', ')
    );

    setDraft('');
    setAttempted(false);
    setActiveIndex(-1);
    setFocused(false);
    inputRef.current?.focus();
  };

  const recipients = parseRecipientList(value).items;

  const commitDraft = (raw: string = draft) => {
    const parsed = parseRecipientList(raw);

    if (!parsed.items.length) {
      setDraft('');
      setAttempted(false);
      return true;
    }

    if (parsed.invalid.length) {
      setAttempted(true);
      return false;
    }

    setValue((previous) =>
      uniqueRecipients([
        ...parseRecipientList(previous).items,
        ...parsed.items
      ]).join(', ')
    );

    setDraft('');
    setAttempted(false);

    return true;
  };

  const removeRecipient = (address: string) => {
    setValue((previous) =>
      parseRecipientList(previous).items
        .filter(
          (item) => item.toLowerCase() !== address.toLowerCase()
        )
        .join(', ')
    );
  };

  const invalidDraft = attempted &&
    parseRecipientList(draft).invalid.length > 0;

  return (
    <Box ref={anchorRef} sx={{
      width: '100%',
      minWidth: 0,
      mt: compact ? 0.8 : 1.5,
      mb: compact ? 0.5 : 1
    }}>

      <Box
        sx={{
          border: '1px solid',
          borderColor: invalidDraft
            ? 'error.main'
            : 'rgba(255,255,255,0.18)',
          borderRadius: '12px',
          px: 1.2,
          py: compact ? 0.4 : 0.8,
          minWidth: 0,
          transition: 'border-color 150ms',
          '&:focus-within': {
            borderColor: invalidDraft
              ? 'error.main'
              : 'primary.main'
          }
        }}
      >

        <Typography
          variant="caption"
          sx={{
            color: 'text.secondary',
            fontWeight: 600
          }}
        >
          {label}
        </Typography>

        <Box sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 0.6,
          minWidth: 0
        }}>

          {recipients.map((address) => (
            <Chip
              key={address.toLowerCase()}
              label={address}
              size="small"
              color={
                isValidRecipient(address)
                  ? 'primary'
                  : 'error'
              }
              variant="outlined"
              onDelete={
                disabled
                  ? undefined
                  : () => removeRecipient(address)
              }
              sx={{
                maxWidth: '100%',
                borderRadius: '8px',
                bgcolor: 'rgba(59,130,246,0.10)',
                '& .MuiChip-label': {
                  fontSize: '12px',
                  fontWeight: 500
                }
              }}
            />
          ))}

          <TextField
            inputRef={inputRef}
            variant="standard"
            size="small"
            value={draft}
            disabled={disabled}
            placeholder={
              recipients.length
                ? 'Agregar otro...'
                : 'ejemplo@correo.com'
            }
            name={name}
            autoComplete="new-password"

            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              setFocused(true);
              setAttempted(false);

              if (/[,;\r\n]$/.test(next)) {
                commitDraft(next);
              }
            }}

            onFocus={() => {
              setFocused(true);
              setActiveIndex(-1);
            }}

            onBlur={() => {
              setFocused(false);
              setActiveIndex(-1);
              commitDraft();
            }}

            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;

              if (event.key === 'Escape') {
                setFocused(false);
                setActiveIndex(-1);
                event.preventDefault();
                return;
              }

              if (
                matches.length > 0 &&
                (event.key === 'ArrowDown' ||
                 event.key === 'ArrowUp')
              ) {
                event.preventDefault();
                setFocused(true);

                setActiveIndex((previous) =>
                  event.key === 'ArrowDown'
                    ? (previous + 1) % matches.length
                    : previous <= 0
                      ? matches.length - 1
                      : previous - 1
                );

                return;
              }

              if (
                event.key === 'Enter' &&
                focused &&
                activeIndex >= 0 &&
                matches[activeIndex]
              ) {
                event.preventDefault();
                event.stopPropagation();

                selectSuggestion(matches[activeIndex]);
                return;
              }

              const separator = [
                'Enter',
                ',',
                ';'
              ].includes(event.key);

              if (separator || event.key === 'Tab') {

                if (separator) {
                  event.preventDefault();
                  event.stopPropagation();
                }

                commitDraft();
              }

              if (
                event.key === 'Backspace' &&
                !draft &&
                recipients.length > 0
              ) {
                event.preventDefault();
                removeRecipient(
                  recipients[recipients.length - 1]
                );
              }
            }}

            onPaste={(event) => {
              const pasted = event.clipboardData.getData('text');

              if (/[,;\r\n]/.test(pasted)) {
                event.preventDefault();

                const combined = [draft, pasted]
                  .filter(Boolean)
                  .join('; ')
                  .replace(/\r?\n/g, '; ');

                setDraft(combined);
                commitDraft(combined);
              }
            }}

            slotProps={{
              input: {
                disableUnderline: true
              },
              htmlInput: {
                'aria-label': label,
                'data-lpignore': 'true',
                'data-1p-ignore': 'true',
                'aria-autocomplete': 'none',
                autoComplete: 'new-password',
                'data-form-type': 'other',
                spellCheck: false,
                inputMode: 'email'
              }
            }}

            sx={{
              flex: '1 1 140px',
              minWidth: '100px',
              maxWidth: '100%',
              m: '0 !important',
              '& input': {
                fontSize: '13px',
                py: 0.65
              }
            }}
          />

        </Box>
      </Box>

      <Popper
        open={focused && !disabled && matches.length > 0}
        anchorEl={anchorRef.current}
        placement="bottom-start"
        sx={{
          zIndex: 1500,
          width: 'min(380px, calc(100vw - 24px))'
        }}
      >
        <Paper
          elevation={8}
          sx={{
            mt: 0.5,
            borderRadius: '10px',
            border: '1px solid rgba(255,255,255,0.12)',
            bgcolor: 'background.paper',
            maxHeight: 155,
            overflowY: 'auto'
          }}
        >
          

          <Box role="listbox" aria-label="Destinatarios sugeridos">
            {matches.map((address, index) => (
              <Box
                key={address.toLowerCase()}
                onMouseEnter={() => setActiveIndex(index)}
                sx={{
                  display: 'flex',
                  alignItems: 'stretch',
                  minHeight: 30,
                  bgcolor: index === activeIndex
                    ? 'action.selected'
                    : 'transparent'
                }}
              >
                <Button
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  tabIndex={-1}
                  onPointerDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => selectSuggestion(address)}
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 30,
                    px: 1.2,
                    py: 0.4,
                    justifyContent: 'flex-start',
                    textTransform: 'none',
                    textAlign: 'left',
                    color: 'text.primary',
                    fontSize: '12px',
                    borderRadius: 0,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {address}
                </Button>

                <Button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Eliminar sugerencia ${address}`}
                  title="Eliminar del historial"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();

                    setActiveIndex(-1);
                    void onDeleteSuggestion(address);
                  }}
                  sx={{
                    minWidth: 30,
                    width: 30,
                    p: 0,
                    borderRadius: 0,
                    color: 'text.secondary',
                    fontSize: '17px',
                    '&:hover': {
                      color: 'error.main',
                      bgcolor: 'rgba(239,68,68,0.10)'
                    }
                  }}
                >
                  ×
                </Button>
              </Box>
            ))}
          </Box>
        </Paper>
      </Popper>

      {invalidDraft && (
        <Typography
          variant="caption"
          color="error"
          sx={{ pl: 1 }}
        >
          Revisa la dirección de correo electrónico.
        </Typography>
      )}

    </Box>
  );
};

// PIXEL_RECIPIENT_HISTORY_V1

const recipientHistoryRef = (uid: string) =>
  doc(db, 'users', uid, 'preferences', 'recipientHistory');

const normalizeHistoryAddresses = (
  values: unknown[],
  ownEmail: string
): string[] => {
  return uniqueRecipients(
    values
      .filter((value): value is string =>
        typeof value === 'string'
      )
      .flatMap((value) => parseRecipientList(value).items)
      .map((value) => value.toLowerCase())
      .filter((value) =>
        isValidRecipient(value) &&
        value !== ownEmail.toLowerCase()
      )
  );
};

const ensureRecipientHistory = async (
  uid: string,
  ownEmail: string
) => {
  const ref = recipientHistoryRef(uid);
  const existing = await getDocFromServer(ref);

  // Incluso un registro vacio cuenta como inicializado.
  if (existing.exists()) return;

  const historical = await getDocsFromServer(
    query(
      collection(db, 'emails'),
      where('userId', '==', uid)
    )
  );

  const addresses: unknown[] = [];

  const asArray = (value: unknown): unknown[] =>
    Array.isArray(value) ? value : [value];

  for (const snapshot of historical.docs) {
    const email = snapshot.data();

    if (email.deleted === true) continue;

    if (email.direction === 'inbound') {
      addresses.push(email.fromEmail || email.from || '');
    } else if (email.status === 'sent') {
      addresses.push(
        ...asArray(email.to),
        ...asArray(email.cc),
        ...asArray(email.bcc)
      );
    }
  }

  const normalized = normalizeHistoryAddresses(
    addresses,
    ownEmail
  );

  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);

    if (!current.exists()) {
      transaction.set(ref, {
        addresses: normalized,
        schemaVersion: 1
      });
    }
  });
};

const Redactar = () => {
  const { user } = useAuth();
  const { emails } = useEmails();
  const { signatures, activeSignature, activeSignatureId, activateSignature, preferences } = useSignatures();
  const { showToast } = useToast();
  const { setSafetyState } = usePwaUpdate();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Registrar estado de redacción (isComposing) en el contexto de PWA Update
  useEffect(() => {
    setSafetyState({ isComposing: true });
    return () => {
      setSafetyState({ isComposing: false, isUploading: false, isSending: false, isSavingDraft: false });
    };
  }, []);

  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // PIXEL_SENDER_ALIAS_V1

  const [senderAlias, setSenderAlias] = useState('');
  const [editingSender, setEditingSender] = useState(false);

  const canEditSender =
    user?.uid === "NqkfuUyz9LMTTjVhs5P1jJjHgAM2" &&
    user?.email?.toLowerCase() === 'david.lachira@pixel.com.pe';

  const normalizedSenderAlias = senderAlias.trim().toLowerCase();

  const senderAliasValid =
    !normalizedSenderAlias ||
    (
      normalizedSenderAlias.length <= 64 &&
      /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/.test(normalizedSenderAlias)
    );

  const effectiveSender =
    canEditSender && normalizedSenderAlias
      ? `${normalizedSenderAlias}@pixel.com.pe`
      : (user?.email || '');

  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');

  const [draftTo, setDraftTo] = useState('');
  const [draftCc, setDraftCc] = useState('');
  const [draftBcc, setDraftBcc] = useState('');

  const [recipientHistory, setRecipientHistory] = useState<{
    uid: string;
    addresses: string[];
  } | null>(null);

  useEffect(() => {
    if (!user?.uid) return;

    const uid = user.uid;
    const ownEmail = user.email || '';
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const initialize = async () => {
      await ensureRecipientHistory(uid, ownEmail);

      if (cancelled) return;

      unsubscribe = onSnapshot(
        recipientHistoryRef(uid),
        (snapshot) => {
          if (cancelled) return;

          const values = snapshot.data()?.addresses;

          setRecipientHistory({
            uid,
            addresses: Array.isArray(values)
              ? normalizeHistoryAddresses(values, ownEmail)
              : []
          });
        },
        (error) => {
          console.error(
            '[RECIPIENT HISTORY] Error de lectura',
            error
          );
        }
      );
    };

    void initialize().catch((error) => {
      console.error(
        '[RECIPIENT HISTORY] Error de inicializacion',
        error
      );
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user?.uid, user?.email]);

  const recipientSuggestions = useMemo(() => {
    if (recipientHistory?.uid !== user?.uid) return [];

    return [...(recipientHistory?.addresses || [])].reverse();
  }, [recipientHistory, user?.uid]);

  const deleteRecipientSuggestion = async (
    address: string
  ) => {
    if (!user?.uid) return;

    try {
      await updateDoc(recipientHistoryRef(user.uid), {
        addresses: arrayRemove(address.toLowerCase())
      });

      console.info(
        '[RECIPIENT HISTORY] Direccion eliminada'
      );
    } catch (error) {
      console.error('[RECIPIENT HISTORY] Error', error);

      alert('No se pudo eliminar la sugerencia.');
    }
  };

  const rememberRecipientHistory = async (
    values: string[]
  ) => {
    if (!user?.uid) return;

    const uid = user.uid;
    const ownEmail = user.email || '';

    const addresses = normalizeHistoryAddresses(
      values,
      ownEmail
    );

    if (!addresses.length) return;

    if (recipientHistory?.uid !== uid) {
      await ensureRecipientHistory(uid, ownEmail);
    }

    await updateDoc(recipientHistoryRef(uid), {
      addresses: arrayUnion(...addresses)
    });
  };


  const excludedRecipients = useMemo(() =>
    uniqueRecipients([
      ...parseRecipientList(to).items,
      ...parseRecipientList(cc).items,
      ...parseRecipientList(bcc).items
    ]),
    [to, cc, bcc]
  );

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  // Controlar visibilidad de campos opcionales CC/BCC en móviles
  const [showCcBcc, setShowCcBcc] = useState(() => {
    return Boolean(cc || bcc);
  });
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);

  // PIXEL_DIRECT_SHARE_V1
  const sharedAttachmentsRef = useRef(attachments);
  const processedShareSessions = useRef(new Set<string>());

  sharedAttachmentsRef.current = attachments;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const whatsappInputRef = useRef<HTMLInputElement>(null);
  const [pendingImportFiles, setPendingImportFiles] = useState<File[]>([]);
  const [importConversation, setImportConversation] = useState('');
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importSourceLabel, setImportSourceLabel] = useState('WhatsApp');
  const [activeShareSession, setActiveShareSession] = useState<string | null>(null);

  const [addSignature, setAddSignature] = useState(true);
  const [insertedSignatureId, setInsertedSignatureId] = useState<string | null>(null);
  const [signatureMenuAnchor, setSignatureMenuAnchor] = useState<null | HTMLElement>(null);

  // PIXEL_COMPOSE_FIT_V1
  const [fitCompose, setFitCompose] = useState(true);
  const [fitHeight, setFitHeight] = useState(0);
  const composeRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!fitCompose) return;

    const measure = () => {
      const root = composeRootRef.current;
      if (!root) return;

      const viewport = window.visualViewport;
      const bottom = viewport
        ? viewport.height + viewport.offsetTop
        : window.innerHeight;

      const top = Math.max(
        0,
        root.getBoundingClientRect().top
      );

      setFitHeight(
        Math.max(260, Math.floor(bottom - top - 20))
      );
    };

    measure();

    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);

    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [fitCompose, isOnline]);

  const [tabValue, setTabValue] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingAssetsDialogOpen, setPendingAssetsDialogOpen] = useState(false);

  // Sincronizar el estado de envío con el contexto de PWA Update
  useEffect(() => {
    setSafetyState({ isSending: sending });
  }, [sending]);

  // Nombre de la firma insertada actualmente
  const insertedSignatureName = useMemo(() => {
    if (!insertedSignatureId) return 'Ninguna';
    const sig = signatures.find(s => s.id === insertedSignatureId);
    return sig ? sig.name : 'Personalizada';
  }, [signatures, insertedSignatureId]);

  const cleanupShareSession = async (sessionId: string | null) => {
    if (!sessionId || !('caches' in window)) return;
    try {
      const cache = await caches.open('pixelmail-share-target-v1');
      const metaKey = `/__pixelmail-share-meta/${sessionId}`;
      const metaResponse = await cache.match(metaKey);
      if (metaResponse) {
        const metadata = await metaResponse.json();
        const items = Array.isArray(metadata?.files) ? metadata.files : [];
        await Promise.all(items.map((item: any) => cache.delete(item.cacheUrl)));
      }
      await cache.delete(metaKey);
    } catch (error) {
      console.warn('[PIXEL MAIL SHARE] No se pudo limpiar la sesión temporal', error);
    }
  };

  const startImportValidation = (
    files: File[],
    sourceLabel = 'WhatsApp',
    shareSession: string | null = null
  ) => {
    if (files.length === 0) return;

    const currentBytes = attachments.reduce((total, item) => total + item.size, 0);
    const incomingBytes = files.reduce((total, file) => total + file.size, 0);
    const maxBytes = 10 * 1024 * 1024;

    if (currentBytes + incomingBytes > maxBytes) {
      setError('El tamaño total de los adjuntos no puede superar los 10 MB.');
      void cleanupShareSession(shareSession);
      return;
    }

    setPendingImportFiles(files);
    setImportConversation('');
    setImportSourceLabel(sourceLabel);
    setActiveShareSession(shareSession);
    setImportDialogOpen(true);
  };

  const confirmImport = async () => {
    const conversation = importConversation.trim();
    if (!conversation) {
      setError('Confirma el nombre de la conversación de WhatsApp antes de adjuntar los archivos.');
      return;
    }

    const sessionId = activeShareSession || crypto.randomUUID();
    const importedItems: AttachmentItem[] = pendingImportFiles.map((file) => ({
      id: crypto.randomUUID(),
      file,
      name: file.name,
      type: file.type,
      size: file.size,
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      source: activeShareSession ? 'share' : 'whatsapp',
      sourceSessionId: sessionId,
      sourceLabel: `WhatsApp · ${conversation}`
    }));

    setAttachments((current) => [...current, ...importedItems]);
    setImportDialogOpen(false);
    setPendingImportFiles([]);
    setImportConversation('');
    setError('');

    if (activeShareSession) {
      await cleanupShareSession(activeShareSession);
      setActiveShareSession(null);
      navigate('/redactar', { replace: true });
    }

    showToast({
      message: `${importedItems.length} archivo${importedItems.length === 1 ? '' : 's'} adjuntado${importedItems.length === 1 ? '' : 's'}`,
      subtitle: `Conversación: ${conversation}`,
      severity: 'success'
    });
  };

  const cancelImport = async () => {
    pendingImportFiles.forEach((file) => {
      const possibleUrl = (file as any).previewUrl;
      if (possibleUrl) URL.revokeObjectURL(possibleUrl);
    });
    setImportDialogOpen(false);
    setPendingImportFiles([]);
    setImportConversation('');
    if (activeShareSession) {
      await cleanupShareSession(activeShareSession);
      setActiveShareSession(null);
      navigate('/redactar', { replace: true });
    }
  };

  useEffect(() => {
    const shareSession = searchParams.get('shareSession');
    const shareError = searchParams.get('shareError');

    if (shareError === 'tooLarge') {
      setError('Los archivos compartidos superan el límite de 10 MB.');
      return;
    }

    if (shareError === '1') {
      setError('Android no pudo entregar los archivos compartidos. Intenta compartirlos nuevamente con Pixel Mail.');
      return;
    }

    if (!shareSession || sending || !('caches' in window)) return;

    let cancelled = false;

    const loadSharedFiles = async () => {
      try {
        const cache = await caches.open('pixelmail-share-target-v1');
        const metaResponse = await cache.match(`/__pixelmail-share-meta/${shareSession}`);
        if (!metaResponse) {
          throw new Error('No se encontró la sesión de archivos compartidos');
        }

        const metadata = await metaResponse.json();
        const items = Array.isArray(metadata?.files) ? metadata.files : [];
        const sharedFiles: File[] = [];

        for (const item of items) {
          const response = await cache.match(item.cacheUrl);
          if (!response) {
            throw new Error('Archivo compartido incompleto');
          }
          const blob = await response.blob();
          sharedFiles.push(new File(
            [blob],
            item.name || 'archivo',
            {
              type: item.type || blob.type || 'application/octet-stream',
              lastModified: item.lastModified || Date.now()
            }
          ));
        }

        if (cancelled) return;
        if (sharedFiles.length === 0) {
          throw new Error('No se recibieron archivos');
        }

        if (processedShareSessions.current.has(shareSession)) {
          return;
        }

        const currentAttachments = sharedAttachmentsRef.current;

        const currentBytes = currentAttachments.reduce(
          (total, item) => total + item.size, 0
        );

        const incomingBytes = sharedFiles.reduce(
          (total, file) => total + file.size, 0
        );

        const maxBytes = 10 * 1024 * 1024;

        if (currentBytes + incomingBytes > maxBytes) {
          processedShareSessions.current.add(shareSession);

          setError(
            'El tamaño total de los adjuntos no puede superar los 10 MB.'
          );

          await cleanupShareSession(shareSession);

          if (!cancelled) {
            navigate('/redactar', { replace: true });
          }

          return;
        }

        const importedItems: AttachmentItem[] = sharedFiles.map(
          (file) => ({
            id: crypto.randomUUID(),
            file,
            name: file.name,
            type: file.type || 'application/octet-stream',
            size: file.size,
            previewUrl: file.type.startsWith('image/')
              ? URL.createObjectURL(file)
              : undefined,
            source: 'share',
            sourceSessionId: shareSession,
            sourceLabel: 'Compartido desde Android'
          })
        );

        processedShareSessions.current.add(shareSession);

        const nextAttachments = [
          ...currentAttachments,
          ...importedItems
        ];

        sharedAttachmentsRef.current = nextAttachments;

        setAttachments(nextAttachments);
        setTabValue(0);
        setError('');

        showToast({
          message: `${importedItems.length} archivo${importedItems.length === 1 ? '' : 's'} adjuntado${importedItems.length === 1 ? '' : 's'}`,
          subtitle: 'Compartido desde Android',
          severity: 'success'
        });

        await cleanupShareSession(shareSession);

        if (!cancelled) {
          navigate('/redactar', { replace: true });
        }
      } catch (error) {
        console.error('[PIXEL MAIL SHARE] Error recuperando archivos compartidos', error);
        setError('No se pudieron recuperar los archivos compartidos. Intenta compartirlos nuevamente.');
        void cleanupShareSession(shareSession);
      }
    };

    void loadSharedFiles();
    return () => {
      cancelled = true;
    };
  }, [searchParams, sending]);

  // Cargar correo referenciado para responder/reenviar o cargar firma activa por defecto
  useEffect(() => {
    const loadDraftOrReference = async () => {
      if (!user) return;

      const replyId = searchParams.get('replyTo');
      const forwardId = searchParams.get('forward');

      let initialBody = '<p></p>';
      let initialTo = '';
      let initialSubject = '';

      if (replyId && emails.length > 0) {
        const source = emails.find(e => e.id === replyId);
        if (source) {
          initialTo = source.fromEmail || source.from || '';
          initialSubject = source.subject.startsWith('Re:') ? source.subject : `Re: ${source.subject}`;
          const formattedDate = source.receivedAt ? new Date(source.receivedAt).toLocaleString('es-PE') : '';

          initialBody = `
            <p></p>
            <br>
            <blockquote style="border-left: 2px solid #CBD5E1; padding-left: 12px; margin-left: 0; color: #64748B;">
              <strong>El ${formattedDate}, ${source.fromName || source.fromEmail || source.from} escribió:</strong><br>
              ${source.html || source.text}
            </blockquote>
          `;

          setTo(initialTo);
          setSubject(initialSubject);
          if (initialTo) {
            setShowCcBcc(true);
          }

          const shouldInsert = preferences.includeInReplies;
          setAddSignature(shouldInsert);

          if (shouldInsert && activeSignature) {
            const scaledHtml = applyScaleToHTML(activeSignature.html, activeSignature.scale || 0.8);
            initialBody = setOrReplaceSignatureInHTML(initialBody, activeSignature.id, scaledHtml);
            setInsertedSignatureId(activeSignature.id);
          }
          setMessage(initialBody);
          return;
        }
      }

      if (forwardId && emails.length > 0) {
        const source = emails.find(e => e.id === forwardId);
        if (source) {
          initialSubject = source.subject.startsWith('Fwd:') ? source.subject : `Fwd: ${source.subject}`;
          const formattedDate = source.receivedAt ? new Date(source.receivedAt).toLocaleString('es-PE') : '';

          initialBody = `
            <p></p>
            <br>
            <blockquote style="border-left: 2px solid #CBD5E1; padding-left: 12px; margin-left: 0; color: #64748B;">
              <strong>---------- Mensaje reenviado ----------</strong><br>
              <strong>De:</strong> ${source.fromName || source.fromEmail || source.from}<br>
              <strong>Fecha:</strong> ${formattedDate}<br>
              <strong>Asunto:</strong> ${source.subject}<br><br>
              ${source.html || source.text}
            </blockquote>
          `;

          setSubject(initialSubject);

          const shouldInsert = preferences.includeInForwards;
          setAddSignature(shouldInsert);

          if (shouldInsert && activeSignature) {
            const scaledHtml = applyScaleToHTML(activeSignature.html, activeSignature.scale || 0.8);
            initialBody = setOrReplaceSignatureInHTML(initialBody, activeSignature.id, scaledHtml);
            setInsertedSignatureId(activeSignature.id);
          }
          setMessage(initialBody);
          return;
        }
      }

      // Redacción nueva estándar
      const shouldInsert = preferences.includeInNewEmails;
      setAddSignature(shouldInsert);

      if (shouldInsert && activeSignature) {
        const scaledHtml = applyScaleToHTML(activeSignature.html, activeSignature.scale || 0.8);
        initialBody = setOrReplaceSignatureInHTML(initialBody, activeSignature.id, scaledHtml);
        setInsertedSignatureId(activeSignature.id);
      }
      setMessage(initialBody);
    };

    loadDraftOrReference();
  }, [user, emails, activeSignatureId, activeSignature]);

  // Manejar el toggle manual de firma
  const handleToggleSignature = (checked: boolean) => {
    setAddSignature(checked);
    if (checked) {
      if (activeSignature) {
        const scaledHtml = applyScaleToHTML(activeSignature.html, activeSignature.scale || 0.8);
        const nextBody = setOrReplaceSignatureInHTML(message, activeSignature.id, scaledHtml);
        setMessage(nextBody);
        setInsertedSignatureId(activeSignature.id);
        showToast({ message: 'Firma insertada en el correo', severity: 'success' });
      } else {
        showToast({ message: 'No se pudo cargar la firma activa', subtitle: 'Selecciona una firma activa en Configuración.', severity: 'error' });
      }
    } else {
      const nextBody = removeSignatureFromHTML(message);
      setMessage(nextBody);
      setInsertedSignatureId(null);
      showToast({ message: 'Firma retirada del correo', severity: 'success' });
    }
  };

  // Cambiar firma específica desde el selector rápido en el redactor
  const handleSelectSignature = (sig: Signature) => {
    setSignatureMenuAnchor(null);
    setAddSignature(true);
    const scaledHtml = applyScaleToHTML(sig.html, sig.scale || 0.8);
    const nextBody = setOrReplaceSignatureInHTML(message, sig.id, scaledHtml);
    setMessage(nextBody);
    setInsertedSignatureId(sig.id);
    showToast({ message: 'Firma reemplazada en este correo', subtitle: `Se insertó “${sig.name}”.`, severity: 'success' });
  };

  // Definir firma seleccionada como "Usar siempre esta firma" (Firma activa)
  const handleSetAlwaysUse = async () => {
    setSignatureMenuAnchor(null);
    if (!insertedSignatureId) return;
    try {
      await activateSignature(insertedSignatureId);
      showToast({
        message: 'Firma activa actualizada',
        subtitle: `“${insertedSignatureName}” ya está configurada como predeterminada.`,
        severity: 'success'
      });
    } catch (err: any) {
      showToast({ message: 'Error al actualizar firma predeterminada', subtitle: err.message, severity: 'error' });
    }
  };

  const resolveComposeRecipients = () => {
    const groups = [
      { label: 'Para', raw: [to, draftTo].join(', ') },
      { label: 'CC', raw: [cc, draftCc].join(', ') },
      { label: 'CCO', raw: [bcc, draftBcc].join(', ') }
    ];

    const parsed = groups.map((group) => ({
      label: group.label,
      ...parseRecipientList(group.raw)
    }));

    const invalid = parsed.filter(
      (group) => group.invalid.length > 0
    );

    if (invalid.length) {
      setError(
        'Revisa los destinatarios de: ' +
        invalid.map((group) => group.label).join(', ')
      );

      return null;
    }

    return {
      to: parsed[0].items.join(', '),
      cc: parsed[1].items.join(', '),
      bcc: parsed[2].items.join(', ')
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || sending) return;

    if (!isOnline) {
      setError('No puedes enviar correos mientras estás sin conexión a internet. Tu borrador se mantendrá a salvo aquí.');
      return;
    }

    const html = message;
    const bodyText = html
      ?.replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ");

    const hasText = Boolean(bodyText?.trim());
    const hasHtmlContent = Boolean(
      html
        ?.replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/g, " ")
        .trim()
    );
    const hasAttachments = attachments.length > 0;
    const hasInlineImage = /<img[\s\S]*?>/i.test(html || "");

    const hasContent = hasText || hasHtmlContent || hasInlineImage || hasAttachments;

    const missingFields: string[] = [];
    const resolved = resolveComposeRecipients();
    if (!resolved) return;

    if (!resolved.to) missingFields.push("destinatario");
    if (!subject?.trim()) missingFields.push("asunto");
    if (!hasContent) missingFields.push("contenido o archivo adjunto");

    if (missingFields.length > 0) {
      setError(`Falta completar: ${missingFields.join(", ")}`);
      return;
    }

    if (html.includes('blob:')) {
      setError('No se pueden enviar imágenes locales ("blob:"). Por favor, sube la imagen o espera a que termine de cargarse.');
      return;
    }

    // Registrar el estado del HTML antes de reemplazar imágenes
    logHTMLStructure(message, "ANTES de reemplazar imágenes");

    // Antes de insertar/enviar, verificar recursos de la firma actual
    if (insertedSignatureId) {
      const currentSig = signatures.find(s => s.id === insertedSignatureId);
      if (currentSig && currentSig.html.includes('assets/')) {
        setPendingAssetsDialogOpen(true);
        return;
      }
    }

    sendEmailProceed();
  };

  const sendEmailProceed = async () => {
    if (!user || sending) return;

    if (canEditSender && !senderAliasValid) {
      setError('Revisa el alias del remitente.');
      return;
    }

    const resolved = resolveComposeRecipients();
    if (!resolved) return;

    if (!resolved.to) {
      setError('Falta completar el destinatario.');
      return;
    }

    // Obtener la firma seleccionada o la activa
    const selectedSignature = signatures.find(s => s.id === insertedSignatureId) || activeSignature;

    let bodyHtml = message;
    let signatureHtml = '';

    // Extraer el texto libre (bodyHtml) removiendo el contenedor de la firma del editor si existe
    bodyHtml = removeSignatureFromHTML(bodyHtml);

    if (addSignature) {
      if (!selectedSignature) {
        setError("No se pudo cargar la firma seleccionada. Recarga la página o vuelve a guardar la firma.");
        return;
      }
      signatureHtml = applyScaleToHTML(selectedSignature.html, selectedSignature.scale || 0.8);

      if (!signatureHtml.trim()) {
        setError("No se pudo cargar la firma seleccionada. Recarga la página o vuelve a guardar la firma.");
        return;
      }
    }

    let finalHtml = addSignature ? `${bodyHtml}<br><br>${signatureHtml}` : bodyHtml;
    finalHtml = cleanHTMLOfEmptyBRs(finalHtml);

    // Procesar imágenes inline (data URI) en el finalHtml
    const docParser = new DOMParser();
    const parsedDoc = docParser.parseFromString(finalHtml, 'text/html');
    const images = parsedDoc.querySelectorAll('img');
    const tempInlineFiles: File[] = [];
    const inlineMetadata: any[] = [];

    images.forEach((img, idx) => {
      const src = img.getAttribute('src');
      if (src && src.startsWith('data:image/')) {
        const mime = src.split(',')[0].match(/:(.*?);/)?.[1] || 'image/png';
        const ext = getExtensionFromMime(mime);
        const filename = `pixel-inline-${Date.now()}-${idx}.${ext}`;
        const contentId = `pixel-inline-${Date.now()}-${idx}`;

        try {
          const file = dataURLtoFile(src, filename);
          tempInlineFiles.push(file);
          inlineMetadata.push({
            filename,
            contentId,
            disposition: 'inline'
          });

          // Reemplazar src con cid
          img.setAttribute('src', `cid:${contentId}`);
        } catch (e) {
          console.error("Error converting inline image to file:", e);
        }
      }
    });

    if (tempInlineFiles.length > 0) {
      finalHtml = parsedDoc.body.innerHTML;
    }

    // Registrar el estado del HTML después de reemplazar imágenes
    logHTMLStructure(finalHtml, "DESPUÉS de reemplazar imágenes");

    // LOGS OBLIGATORIOS REQUERIDOS
    console.log("SIGNATURE SELECTED", selectedSignature);
    console.log("SIGNATURE HTML LENGTH", signatureHtml?.length ?? 0);
    console.log("BODY HTML LENGTH", bodyHtml?.length ?? 0);
    console.log("FINAL HTML LENGTH", finalHtml?.length ?? 0);

    setSending(true);
    setError('');
    setPendingAssetsDialogOpen(false);

    try {
      const idToken = await user.getIdToken();

      const functionUrl = import.meta.env.VITE_SEND_EMAIL_URL;
      if (!functionUrl) {
        throw new Error("VITE_SEND_EMAIL_URL no configurada");
      }

      const bodyTextFinal = finalHtml
        ?.replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/g, " ");

      console.log("[PIXEL MAIL] Enviando correo", {
        to,
        subject,
        textLength: bodyTextFinal?.length || 0,
        htmlLength: finalHtml?.length || 0,
        attachmentCount: attachments.length,
        inlineCount: tempInlineFiles.length
      });

      const formData = new FormData();
      if (canEditSender && normalizedSenderAlias) {
        formData.append('senderEmail', effectiveSender);
      }

      formData.append('to', resolved.to);
      formData.append('subject', subject);
      if (resolved.cc) formData.append('cc', resolved.cc);
      if (resolved.bcc) formData.append('bcc', resolved.bcc);
      formData.append('html', finalHtml); // Usar finalHtml para Resend
      formData.append('text', bodyTextFinal || '');

      if (inlineMetadata.length > 0) {
        formData.append('inlineMetadata', JSON.stringify(inlineMetadata));
      }

      // Adjuntos convencionales
      attachments.forEach((item) => {
        if (item.file) {
          formData.append('attachments', item.file, item.name);
        }
      });

      // Adjuntos inline
      tempInlineFiles.forEach((file) => {
        formData.append('attachments', file, file.name);
      });

      console.log('[RESEND] sending');
      const response = await fetch(functionUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${idToken}`
        },
        body: formData
      });

      const responseData = await response.json();

      if (!response.ok) {
        console.log('[RESEND] error');
        throw new Error(responseData.error || 'Error al enviar el correo');
      }

      console.log('[RESEND] success');
      console.log('[FIRESTORE] email saved in backend');

      void rememberRecipientHistory([
        resolved.to,
        resolved.cc,
        resolved.bcc
      ]).catch((error) => {
        console.warn(
          '[RECIPIENT HISTORY] No se pudo actualizar',
          error
        );
      });

      setSenderAlias('');
      setEditingSender(false);
      setSuccess(true);
      setTo('');
      setCc('');
      setBcc('');
      setDraftTo('');
      setDraftCc('');
      setDraftBcc('');
      setSubject('');
      setMessage('');
      setInsertedSignatureId(null);
      setAddSignature(false);

      attachments.forEach((item) => {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
      setAttachments([]);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err: any) {
      console.error("Error en el envío:", err);
      setError(err.message || 'Error al enviar el correo.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Box
      ref={composeRootRef}
      sx={{
        maxWidth: fitCompose ? 1200 : 900,
        width: '100%',
        mx: 'auto',
        animation: 'fadeIn 200ms ease-in-out',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        boxSizing: 'border-box',
        height: fitCompose
          ? (fitHeight ? `${fitHeight}px` : 'calc(100dvh - 96px)')
          : 'auto'
      }}
    >
      <Dialog open={importDialogOpen} onClose={() => void cancelImport()} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 'bold' }}>Validar conversación de WhatsApp</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
            Se recibieron {pendingImportFiles.length} archivo{pendingImportFiles.length === 1 ? '' : 's'} desde {importSourceLabel}.
            Confirma de qué conversación provienen para mantener este lote separado y ordenado.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            label="Conversación"
            placeholder="Ej. Inversiones Ruiz"
            value={importConversation}
            onChange={(event) => setImportConversation(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && importConversation.trim()) {
                event.preventDefault();
                void confirmImport();
              }
            }}
          />
          <Box sx={{ mt: 2, maxHeight: 220, overflowY: 'auto' }}>
            {pendingImportFiles.map((file, index) => (
              <Typography
                key={`${file.name}-${file.size}-${index}`}
                variant="caption"
                sx={{ display: 'block', py: 0.35, color: 'text.secondary' }}
              >
                • {file.name}
              </Typography>
            ))}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => void cancelImport()} sx={{ textTransform: 'none' }}>
            Cancelar
          </Button>
          <Button
            variant="contained"
            onClick={() => void confirmImport()}
            disabled={!importConversation.trim() || pendingImportFiles.length === 0}
            sx={{ textTransform: 'none', fontWeight: 'bold' }}
          >
            Adjuntar lote
          </Button>
        </DialogActions>
      </Dialog>

      {/* DIÁLOGO ADVERTENCIA RECURSOS LOCALES/PENDIENTES */}
      <Dialog open={pendingAssetsDialogOpen} onClose={() => setPendingAssetsDialogOpen(false)}>
        <DialogTitle sx={{ fontWeight: 'bold', fontSize: '15px' }}>La firma contiene recursos pendientes</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Esta firma tiene imágenes pendientes con rutas locales (ej. <em>assets/</em>) y podría no visualizarse correctamente para el destinatario. ¿Qué deseas hacer?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ flexDirection: 'column', gap: 1, p: 2 }}>
          <Button
            fullWidth
            variant="contained"
            color="primary"
            onClick={() => {
              setPendingAssetsDialogOpen(false);
              navigate('/configuracion');
            }}
            sx={{ textTransform: 'none', fontSize: '12px', fontWeight: 'bold' }}
          >
            Resolver recursos (Subir imágenes públicas)
          </Button>
          <Button
            fullWidth
            variant="outlined"
            onClick={sendEmailProceed}
            sx={{ textTransform: 'none', fontSize: '12px' }}
          >
            Insertar de todas formas (Enviar correo)
          </Button>
          <Button
            fullWidth
            onClick={() => setPendingAssetsDialogOpen(false)}
            sx={{ textTransform: 'none', fontSize: '12px', color: 'text.secondary' }}
          >
            Cancelar
          </Button>
        </DialogActions>
      </Dialog>

      <Box sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        flexShrink: 0,
        gap: 1,
        mb: fitCompose ? 1.5 : 3
      }}>
        <Typography variant="h3" sx={{
          fontWeight: 800,
          color: '#FFFFFF',
          letterSpacing: '-1px',
          fontSize: fitCompose
            ? { xs: '24px', md: '32px' }
            : { xs: 'clamp(30px, 9vw, 42px)', md: '42px' }
        }}>
          Redactar Correo
        </Typography>

        <FormControlLabel
          control={
            <Switch
              checked={fitCompose}
              onChange={(e) => setFitCompose(e.target.checked)}
              color="primary"
              size="small"
            />
          }
          label="Ajustar a pantalla"
          sx={{
            m: 0,
            color: '#B8C1D1',
            '& .MuiFormControlLabel-label': {
              fontSize: '12px',
              fontWeight: 600
            }
          }}
        />
      </Box>

      <Paper
        component="form"
        onSubmit={handleSubmit}
        autoComplete="off"
        sx={{
          p: fitCompose ? { xs: 1.2, sm: 2 } : { xs: 2, sm: 4 },
          borderRadius: '16px',
          border: '1px solid rgba(255,255,255,0.08)',
          bgcolor: '#131722',
          width: '100%',
          maxWidth: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          ...(fitCompose ? {
            flex: 1,
            minHeight: 0
          } : {})
        }}
      >
        <Box sx={{
          minWidth: 0,
          ...(fitCompose ? {
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'auto',
            scrollbarWidth: 'thin',
            pr: 0.5,
            '& .MuiTextField-root': {
              mt: 0.8,
              mb: 0.5
            }
          } : {})
        }}>

        {error && <Alert severity="error" sx={{ mb: 3, borderRadius: '12px' }}>{error}</Alert>}

        {/* Campo "De" compacto y legible en móviles */}
        <Box sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mb: 1.5,
          p: 1.2,
          borderRadius: '8px',
          bgcolor: 'rgba(255,255,255,0.02)',
          border: '1px solid rgba(255,255,255,0.08)',
          width: '100%',
          minWidth: 0,
          boxSizing: 'border-box'
        }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 'bold', minWidth: '28px', flexShrink: 0 }}>
            De:
          </Typography>
          {editingSender && canEditSender ? (
            <>
              <TextField
                size="small"
                value={senderAlias}
                disabled={sending}
                error={!senderAliasValid}
                placeholder={user?.email?.split('@')[0] || 'ventas'}
                onChange={(event) =>
                  setSenderAlias(event.target.value)
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();

                    if (senderAliasValid) {
                      setEditingSender(false);
                    }
                  }
                }}
                slotProps={{
                  htmlInput: {
                    maxLength: 64,
                    autoComplete: 'off',
                    spellCheck: false,
                    'aria-label': 'Alias del remitente'
                  }
                }}
                sx={{
                  flex: 1,
                  maxWidth: 340,
                  minWidth: 0,
                  m: '0 !important'
                }}
              />

              <Typography
                variant="body2"
                sx={{
                  color: 'text.secondary',
                  fontWeight: 600,
                  fontSize: '12px'
                }}
              >
                @pixel.com.pe
              </Typography>

              <Button
                type="button"
                size="small"
                disabled={!senderAliasValid || sending}
                onClick={() => setEditingSender(false)}
                sx={{ textTransform: 'none' }}
              >
                Listo
              </Button>

            </>
          ) : (
            <Typography
              variant="body2"
              sx={{
                flex: 1,
                color: '#FFFFFF',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0
              }}
            >
              {effectiveSender || 'Cargando...'}
            </Typography>
          )}

          {canEditSender && !editingSender && (
            <Button
              type="button"
              size="small"
              disabled={sending}
              onClick={() => setEditingSender(true)}
              sx={{
                textTransform: 'none',
                fontSize: '12px',
                minWidth: 48
              }}
            >
              Editar
            </Button>
          )}

          {canEditSender && senderAlias && (
            <Button
              type="button"
              size="small"
              disabled={sending}
              onClick={() => {
                setSenderAlias('');
                setEditingSender(false);
              }}
              sx={{
                textTransform: 'none',
                fontSize: '11px',
                color: 'text.secondary'
              }}
            >
              Restablecer
            </Button>
          )}
        </Box>

        {/* Campo "Para" con botón CC/CCO integrado para móviles */}
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', width: '100%', minWidth: 0 }}>
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <RecipientField
              label="Para"
              name="pixel_entry_a"
              value={to}
              setValue={setTo}
              draft={draftTo}
              setDraft={setDraftTo}
              suggestions={recipientSuggestions}
              excludedRecipients={excludedRecipients}
              onDeleteSuggestion={deleteRecipientSuggestion}
              compact={fitCompose}
              disabled={sending}
            />
          </Box>

          {!showCcBcc && (
            <Button
              size="small"
              onClick={() => setShowCcBcc(true)}
              sx={{
                textTransform: 'none',
                minWidth: '68px',
                height: '40px',
                borderRadius: '8px',
                mt: 1.0,
                border: '1px solid',
                borderColor: 'rgba(255,255,255,0.15)',
                color: 'text.secondary',
                fontWeight: 'bold',
                fontSize: '11px',
                flexShrink: 0
              }}
            >
              CC/CCO
            </Button>
          )}
        </Box>

        {/* Campos CC y CCO colapsables y apilados en móvil */}
        {showCcBcc && (
          <Box sx={{ display: 'flex', gap: 1.5, flexDirection: { xs: 'column', sm: 'row' }, width: '100%', minWidth: 0, mt: 0.5, mb: 1.0 }}>
            <RecipientField
              label="CC"
              name="pixel_entry_b"
              value={cc}
              setValue={setCc}
              draft={draftCc}
              setDraft={setDraftCc}
              suggestions={recipientSuggestions}
              excludedRecipients={excludedRecipients}
              onDeleteSuggestion={deleteRecipientSuggestion}
              compact={fitCompose}
              disabled={sending}
            />
            <RecipientField
              label="CCO"
              name="pixel_entry_c"
              value={bcc}
              setValue={setBcc}
              draft={draftBcc}
              setDraft={setDraftBcc}
              suggestions={recipientSuggestions}
              excludedRecipients={excludedRecipients}
              onDeleteSuggestion={deleteRecipientSuggestion}
              compact={fitCompose}
              disabled={sending}
            />
          </Box>
        )}

        <TextField
          fullWidth
          label="Asunto"
          size={fitCompose ? "small" : "medium"}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          margin="normal"
          required
          disabled={sending}
          slotProps={{
            input: {
              sx: { borderRadius: '12px' }
            }
          }}
        />

        <Box sx={{ borderBottom: 1, borderColor: 'rgba(255,255,255,0.08)', mb: fitCompose ? 0.5 : 2, mt: fitCompose ? 0.5 : 2 }}>
          <Tabs value={tabValue} onChange={(_, newValue) => setTabValue(newValue)}>
            <Tab label="Redactar" sx={{ color: '#B8C1D1', '&.Mui-selected': { color: '#3B82F6' } }} />
            <Tab label="Vista Previa" sx={{ color: '#B8C1D1', '&.Mui-selected': { color: '#3B82F6' } }} />
          </Tabs>
        </Box>

        {tabValue === 0 ? (
          <>
            <Box sx={fitCompose ? {
              '& > .MuiBox-root': {
                minHeight: 0,
                mt: 0.5,
                mb: 0.5
              },
              '& .MuiBox-root .ProseMirror': {
                minHeight: '100px'
              }
            } : {}}>
              <Editor
                content={message}
                onChange={(html) => setMessage(html)}
              />
            </Box>

            <Box sx={{ display: { xs: 'flex', md: 'none' }, mt: 2, mb: 1 }}>
              <input
                ref={whatsappInputRef}
                type="file"
                multiple
                hidden
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.jpg,.jpeg,.png,.webp,.zip,image/*,video/*,audio/*"
                onChange={(event) => {
                  const selected = Array.from(event.target.files || []);
                  startImportValidation(selected, 'WhatsApp');
                  event.currentTarget.value = '';
                }}
              />
              <Button
                fullWidth
                variant="outlined"
                startIcon={<WhatsAppIcon />}
                onClick={() => whatsappInputRef.current?.click()}
                disabled={sending}
                sx={{
                  textTransform: 'none',
                  borderRadius: '12px',
                  py: 1.2,
                  fontWeight: 'bold'
                }}
              >
                Adjuntar varios desde WhatsApp
              </Button>
            </Box>

            <Box sx={fitCompose ? {
              '& > .MuiBox-root': {
                mt: 0.8
              },
              '& .MuiPaper-root': {
                p: 0.8
              },
              '& .MuiPaper-root > .MuiSvgIcon-root': {
                fontSize: '22px',
                mb: 0
              },
              '& .MuiList-root': {
                py: 0
              },
              '& .MuiListItem-root': {
                py: 0.2
              }
            } : {}}>
              <AttachmentManager
                files={attachments}
                onFilesChange={setAttachments}
                fileInputRef={fileInputRef}
              />
            </Box>
          </>
        ) : (
          <Box
            sx={{
              p: 3,
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: '12px',
              minHeight: fitCompose ? 120 : 300,
              bgcolor: 'rgba(255,255,255,0.01)',
              mt: 2,
              mb: 1,
              color: '#FFFFFF'
            }}
            dangerouslySetInnerHTML={{ __html: message }}
          />
        )}


        </Box>

        <Divider sx={{
          borderColor: 'rgba(255,255,255,0.08)',
          my: fitCompose ? 1 : 3,
          flexShrink: 0
        }} />

        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: fitCompose ? 1 : 2, flexShrink: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <FormControlLabel
              control={
                <Switch
                  checked={addSignature}
                  onChange={(e) => handleToggleSignature(e.target.checked)}
                  color="primary"
                  disabled={sending}
                />
              }
              label="Agregar firma"
              sx={{ color: '#B8C1D1' }}
            />

            {addSignature && (
              <>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={(e) => setSignatureMenuAnchor(e.currentTarget)}
                  sx={{ textTransform: 'none', color: '#B8C1D1', borderColor: 'rgba(255,255,255,0.15)' }}
                >
                  Firma: {insertedSignatureName}
                </Button>

                <Menu
                  anchorEl={signatureMenuAnchor}
                  open={Boolean(signatureMenuAnchor)}
                  onClose={() => setSignatureMenuAnchor(null)}
                >
                  <Typography variant="caption" sx={{ display: 'block', px: 2, py: 0.5, fontWeight: 'bold', color: 'text.secondary' }}>
                    Selecciona una firma:
                  </Typography>
                  <Divider />

                  {signatures.map((sig) => {
                    const isInserted = sig.id === insertedSignatureId;
                    return (
                      <MenuItem
                        key={sig.id}
                        selected={isInserted}
                        onClick={() => handleSelectSignature(sig)}
                        sx={{ fontSize: '12.5px', py: 0.8 }}
                      >
                        {isInserted ? '✓ ' : ''} {sig.name} {sig.id === activeSignatureId ? '(Predeterminada)' : ''}
                      </MenuItem>
                    );
                  })}

                  <MenuItem
                    onClick={() => {
                      setSignatureMenuAnchor(null);
                      handleToggleSignature(false);
                    }}
                    sx={{ fontSize: '12.5px', color: 'error.main' }}
                  >
                    Quitar firma (Sin firma)
                  </MenuItem>

                  {insertedSignatureId && insertedSignatureId !== activeSignatureId && (
                    <>
                      <Divider />
                      <MenuItem onClick={handleSetAlwaysUse} sx={{ fontSize: '12.5px', fontWeight: 'bold', color: 'primary.main' }}>
                        Usar siempre esta firma
                      </MenuItem>
                    </>
                  )}

                  <Divider />
                  <MenuItem onClick={() => { setSignatureMenuAnchor(null); navigate('/configuracion?tab=firmas'); }} sx={{ fontSize: '12.5px' }}>
                    <OpenIcon sx={{ fontSize: '14px', mr: 1 }} /> Administrar firmas
                  </MenuItem>
                </Menu>
              </>
            )}
          </Box>

          <Button
            type="submit"
            variant="contained"
            size="large"
            endIcon={sending || !isOnline ? null : <SendIcon />}
            sx={{
              minWidth: 160,
              py: 1.2,
              borderRadius: '12px',
              background: !isOnline ? '#94A3B8' : 'linear-gradient(135deg, #3B82F6 0%, #1D4ED8 100%)',
              boxShadow: !isOnline ? 'none' : '0 4px 12px rgba(59, 130, 246, 0.3)',
              fontWeight: 'bold',
              color: '#FFFFFF',
              '&:hover': {
                background: !isOnline ? '#94A3B8' : 'linear-gradient(135deg, #2563EB 0%, #1E40AF 100%)',
              }
            }}
            disabled={sending || !isOnline}
          >
            {sending ? <CircularProgress size={24} color="inherit" /> : (!isOnline ? 'Sin conexión' : 'Enviar')}
          </Button>
        </Box>
      </Paper>

      <Snackbar
        open={success}
        autoHideDuration={6000}
        onClose={() => setSuccess(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert onClose={() => setSuccess(false)} severity="success" sx={{ width: '100%', borderRadius: '12px' }}>
          Correo enviado con éxito
        </Alert>
      </Snackbar>
    </Box>
  );
};

export default Redactar;
