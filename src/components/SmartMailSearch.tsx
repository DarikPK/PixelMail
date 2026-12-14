import { useState, useMemo, useEffect, useDeferredValue } from 'react';
import {
  Box,
  Button,
  Typography,
  Dialog,
  DialogTitle,
  DialogContent,
  TextField,
  InputBase,
  IconButton,
  MenuItem,
  Chip,
  Divider,
  Avatar,
  CircularProgress,
  List,
  ListItemButton,
  useMediaQuery,
  useTheme
} from '@mui/material';
import {
  Search as SearchIcon,
  Close as CloseIcon,
  Tune as FilterIcon,
  Attachment as AttachIcon,
  OpenInNew as OpenIcon
} from '@mui/icons-material';
import { useNavigate, useLocation } from 'react-router-dom';
import { useEmails } from '../contexts/EmailContext';
import { useAuth } from '../contexts/AuthContext';
import { getRealAttachments } from '../utils/attachmentHelper';

// PIXEL_SMART_SEARCH_V1

const normalize = (value: string = '') =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const stripHtml = (value: string = '') =>
  value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&([aeiou])acute;/gi, '$1')
    .replace(/&ntilde;/gi, 'n')
    .replace(/&#(\d+);/g, (_, number) => {
      const code = Number(number);
      return code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();

const localDateKey = (value: Date) => {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return '';

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
};

const extractTerms = (value: string) =>
  (value.match(/"[^"]+"|[^\s"]+/g) || [])
    .map((word) => normalize(word.replace(/^"|"$/g, '')))
    .filter(Boolean);

const initialFilters = {
  from: '',
  to: '',
  subject: '',
  filename: '',
  after: '',
  before: ''
};

type Scope =
  | 'all'
  | 'inbound'
  | 'outbound'
  | 'archived'
  | 'trash';

export default function SmartMailSearch(
  { page = false }: { page?: boolean } = {}
) {
  const { emails, loading } = useEmails();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [advanced, setAdvanced] = useState(false);

  // PIXEL_SMART_SEARCH_V2
  const [searchMode, setSearchMode] =
    useState<'basic' | 'advanced'>('basic');
  const [scope, setScope] = useState<Scope>('all');
  const [onlyAttachments, setOnlyAttachments] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState('relevance');
  const [limit, setLimit] = useState(40);

  useEffect(() => {
    if (page || location.pathname === '/buscar') {
      const state = location.state as { query?: string } | null;

      setQuery(
        typeof state?.query === 'string'
          ? state.query
          : ''
      );
    }
  }, [page, location.key, location.pathname, location.state]);

  const deferredQuery = useDeferredValue(query);
  const terms = useMemo(
    () => extractTerms(deferredQuery),
    [deferredQuery]
  );

  useEffect(() => {
    setLimit(40);
  }, [
    query, scope, onlyAttachments,
    onlyUnread, onlyStarred, filters, sort
  ]);

  useEffect(() => {
    if (page) return;

    setOpen(false);
    setQuery('');
    setAdvanced(false);
    setScope('all');
    setFilters(initialFilters);
    setOnlyAttachments(false);
    setOnlyUnread(false);
    setOnlyStarred(false);
    setSort('relevance');
  }, [user?.uid]);

  const activeSearch =
    Boolean(query.trim()) ||
    scope !== 'all' ||
    onlyAttachments ||
    onlyUnread ||
    onlyStarred ||
    Object.values(filters).some(Boolean);

  const indexedEmails = useMemo(() => {
    if ((!open && !page) || !user) return [];

    return emails.map((email) => {
      const sender = normalize([
        email.from,
        email.fromName,
        email.fromEmail
      ].filter(Boolean).join(' '));

      const recipientText = [
        ...(email.to || []),
        ...(email.cc || []),
        ...(email.bcc || [])
      ].join(' ');

      const recipients = normalize(recipientText);
      const subject = normalize(email.subject || '');

      const plainText = email.text?.trim() ||
        stripHtml(email.html || email.body || '');

      const body = normalize(plainText);

      const attachments = getRealAttachments(
        email.attachments,
        email.html
      );

      const filenames = attachments
        .map((item) => item.name || '')
        .filter(Boolean);

      const filename = normalize(filenames.join(' '));

      return {
        email,
        sender,
        recipients,
        recipientText,
        subject,
        body,
        filename,
        filenames,
        preview: plainText.slice(0, 180),
        date: localDateKey(email.receivedAt),
        timestamp: new Date(email.receivedAt).getTime() || 0,
        searchable: [
          sender, recipients, subject, body, filename
        ].join(' ')
      };
    });
  }, [emails, open, user, page]);

  const results = useMemo(() => {
    if (!activeSearch) return [];

    return indexedEmails
      .filter((item) => {
        const email = item.email;

        if (scope === 'trash') {
          if (!email.deleted) return false;
        } else {
          if (email.deleted) return false;

          if (scope === 'inbound' && email.direction !== 'inbound') {
            return false;
          }

          if (scope === 'outbound' && email.direction !== 'outbound') {
            return false;
          }

          if (scope === 'archived' && !email.archived) {
            return false;
          }
        }

        if (onlyAttachments && !item.filenames.length) return false;
        if (onlyUnread && email.read) return false;
        if (onlyStarred && !email.starred) return false;

        if (!item.sender.includes(normalize(filters.from))) return false;
        if (!item.recipients.includes(normalize(filters.to))) return false;
        if (!item.subject.includes(normalize(filters.subject))) return false;
        if (!item.filename.includes(normalize(filters.filename))) return false;

        if (filters.after && (!item.date || item.date < filters.after)) {
          return false;
        }

        if (filters.before && (!item.date || item.date > filters.before)) {
          return false;
        }

        return terms.every((term) => item.searchable.includes(term));
      })
      .map((item) => {
        let score = 0;

        for (const term of terms) {
          if (item.subject.includes(term)) score += 12;
          if (item.sender.includes(term)) score += 8;
          if (item.recipients.includes(term)) score += 8;
          if (item.filename.includes(term)) score += 6;
          if (item.body.includes(term)) score += 2;
        }

        const phrase = normalize(deferredQuery);

        if (phrase && item.subject.includes(phrase)) {
          score += 15;
        }

        return { ...item, score };
      })
      .sort((a, b) => {
        if (sort === 'oldest') {
          return a.timestamp - b.timestamp;
        }

        if (sort === 'recent') {
          return b.timestamp - a.timestamp;
        }

        return b.score - a.score ||
          b.timestamp - a.timestamp;
      });
  }, [
    indexedEmails, activeSearch, scope,
    onlyAttachments, onlyUnread, onlyStarred,
    filters, terms, deferredQuery, sort
  ]);

  const resetSearch = () => {
    setQuery('');
    setScope('all');
    setOnlyAttachments(false);
    setOnlyUnread(false);
    setOnlyStarred(false);
    setFilters(initialFilters);
    setSort('relevance');
    setLimit(40);
  };

  const openEmail = (id: string) => {
    const route = `/recibidos?open=${encodeURIComponent(id)}`;

    // No destruir una redaccion que ya se encuentra abierta.
    if (location.pathname === '/redactar') {
      window.open(route, '_blank', 'noopener,noreferrer');
      return;
    }

    setOpen(false);
    navigate(route);
  };

  const updateFilter = (
    key: keyof typeof initialFilters,
    value: string
  ) => {
    setFilters((previous) => ({
      ...previous,
      [key]: value
    }));
  };

  const showAdvanced =
    !page && searchMode === 'advanced';

  const submitBasicSearch = () => {
    const value = query.trim();

    if (!value) return;

    setSearchMode('basic');
    setAdvanced(false);
    setScope('all');
    setOnlyAttachments(false);
    setOnlyUnread(false);
    setOnlyStarred(false);
    setFilters(initialFilters);
    setSort('relevance');
    setLimit(40);

    // Proteger una redaccion que ya esta abierta.
    if (location.pathname === '/redactar') {
      setOpen(true);
      return;
    }

    setOpen(false);

    navigate('/buscar', {
      state: { query: value }
    });
  };

  const openAdvancedSearch = () => {
    setSearchMode('advanced');
    setAdvanced(true);
    setOpen(true);
  };

  const renderResults = (
    <>
      {showAdvanced && (
        <>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <TextField
              autoFocus
              fullWidth
              size="small"
              placeholder='Ej.: contrato "compraventa"'
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
              slotProps={{
                htmlInput: {
                  'aria-label': 'Buscar palabras o frases'
                }
              }}
            />

            {query && (
              <IconButton
                onClick={() => setQuery('')}
                aria-label="Limpiar texto"
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            )}

            <IconButton
              color={advanced ? 'primary' : 'default'}
              onClick={() => setAdvanced(!advanced)}
              aria-label="Filtros avanzados"
              aria-expanded={advanced}
            >
              <FilterIcon />
            </IconButton>
          </Box>

          <Box sx={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 0.75,
            my: 1.5
          }}>
            {([
              ['all', 'Todos'],
              ['inbound', 'Recibidos'],
              ['outbound', 'Enviados'],
              ['archived', 'Archivados'],
              ['trash', 'Papelera']
            ] as const).map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                size="small"
                clickable
                color={scope === value ? 'primary' : 'default'}
                variant={scope === value ? 'filled' : 'outlined'}
                onClick={() => setScope(value)}
              />
            ))}

            <Chip
              icon={<AttachIcon />}
              label="Con adjuntos"
              size="small"
              clickable
              color={onlyAttachments ? 'primary' : 'default'}
              variant={onlyAttachments ? 'filled' : 'outlined'}
              onClick={() => setOnlyAttachments(!onlyAttachments)}
            />
          </Box>

          {advanced && (
            <Box sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: '1fr',
                sm: '1fr 1fr'
              },
              gap: 1.2,
              p: 1.5,
              mb: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 2
            }}>
              {([
                ['from', 'Remitente'],
                ['to', 'Destinatario'],
                ['subject', 'Asunto'],
                ['filename', 'Nombre del adjunto']
              ] as const).map(([key, label]) => (
                <TextField
                  key={key}
                  label={label}
                  size="small"
                  value={filters[key]}
                  onChange={(event) =>
                    updateFilter(key, event.target.value)
                  }
                />
              ))}

              <TextField
                label="Desde"
                type="date"
                size="small"
                value={filters.after}
                onChange={(event) =>
                  updateFilter('after', event.target.value)
                }
                slotProps={{ inputLabel: { shrink: true } }}
              />

              <TextField
                label="Hasta"
                type="date"
                size="small"
                value={filters.before}
                onChange={(event) =>
                  updateFilter('before', event.target.value)
                }
                slotProps={{ inputLabel: { shrink: true } }}
              />

              <Chip
                label="Solo no leídos"
                clickable
                color={onlyUnread ? 'primary' : 'default'}
                onClick={() => setOnlyUnread(!onlyUnread)}
              />

              <Chip
                label="Solo destacados"
                clickable
                color={onlyStarred ? 'primary' : 'default'}
                onClick={() => setOnlyStarred(!onlyStarred)}
              />
            </Box>
          )}


        </>
      )}

                <Box sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1,
            mb: 1
          }}>
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {activeSearch
                  ? `${results.length} resultado${results.length === 1 ? '' : 's'}`
                  : 'Busca en tu correo'}
              </Typography>

              <Typography variant="caption" color="text.secondary">
                {indexedEmails.length} correos disponibles para buscar
              </Typography>
            </Box>

            {showAdvanced && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {activeSearch && (
                <Button
                  size="small"
                  onClick={resetSearch}
                  sx={{ textTransform: 'none' }}
                >
                  Limpiar filtros
                </Button>
              )}

              <TextField
                select
                size="small"
                value={sort}
                onChange={(event) => setSort(event.target.value)}
                sx={{ minWidth: 110 }}
              >
                <MenuItem value="relevance">Relevancia</MenuItem>
                <MenuItem value="recent">Más recientes</MenuItem>
                <MenuItem value="oldest">Más antiguos</MenuItem>
              </TextField>
            </Box>
            )}
          </Box>

          <Divider />

          {loading && (
            <Box sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              p: 2
            }}>
              <CircularProgress size={18} />
              <Typography variant="caption">
                Cargando correos...
              </Typography>
            </Box>
          )}

          {!activeSearch && (
            <Box sx={{ textAlign: 'center', py: 5 }}>
              <SearchIcon sx={{
                fontSize: 45,
                color: 'text.disabled'
              }} />

              <Typography color="text.secondary" variant="body2">
                Busca por asunto, personas, contenido o adjuntos.
              </Typography>

              <Typography variant="caption" color="text.secondary">
                Utiliza comillas para encontrar una frase exacta.
              </Typography>
            </Box>
          )}

          {activeSearch && !loading && !results.length && (
            <Box sx={{ textAlign: 'center', py: 5 }}>
              <Typography sx={{ fontWeight: 600 }}>
                No hay coincidencias en los correos cargados.
              </Typography>

              <Typography variant="caption" color="text.secondary">
                Prueba con otras palabras o retira algún filtro.
              </Typography>
            </Box>
          )}

          <List disablePadding>
            {results.slice(0, limit).map((item) => {
              const email = item.email;
              const outbound = email.direction === 'outbound';

              const person = outbound
                ? item.recipientText || 'Destinatario'
                : email.fromName || email.fromEmail || email.from || 'Remitente';

              const date = item.timestamp
                ? new Date(item.timestamp).toLocaleDateString('es-PE')
                : '';

              const category = email.deleted
                ? 'Papelera'
                : outbound
                  ? 'Enviado'
                  : email.archived
                    ? 'Archivado'
                    : 'Recibido';

              return (
                <Box key={email.id}>
                  <ListItemButton
                    onClick={() => openEmail(email.id)}
                    sx={{
                      alignItems: 'flex-start',
                      gap: 1.2,
                      px: 0.8,
                      py: 1.4,
                      borderRadius: 1
                    }}
                  >
                    <Avatar sx={{
                      width: 34,
                      height: 34,
                      bgcolor: 'primary.main',
                      fontSize: 14
                    }}>
                      {person.charAt(0).toUpperCase()}
                    </Avatar>

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 1
                      }}>
                        <Typography
                          variant="body2"
                          noWrap
                          sx={{ fontWeight: email.read ? 500 : 700 }}
                        >
                          {outbound ? 'Para: ' : ''}{person}
                        </Typography>

                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ flexShrink: 0 }}
                        >
                          {date}
                        </Typography>
                      </Box>

                      <Typography
                        variant="body2"
                        noWrap sx={{ mt: 0.3, fontWeight: 700 }}
                      >
                        {email.subject || '(Sin asunto)'}
                      </Typography>

                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          overflowWrap: 'anywhere'
                        }}
                      >
                        {item.preview || '(Sin contenido)'}
                      </Typography>

                      <Box sx={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 0.5,
                        mt: 0.7
                      }}>
                        <Chip
                          label={category}
                          size="small"
                          variant="outlined"
                          sx={{ height: 20, fontSize: 10 }}
                        />

                        {item.filenames.slice(0, 2).map((name, index) => (
                          <Chip
                            key={`${name}-${index}`}
                            icon={<AttachIcon />}
                            label={name}
                            size="small"
                            sx={{
                              maxWidth: 180,
                              height: 22,
                              fontSize: 10
                            }}
                          />
                        ))}

                        {item.filenames.length > 2 && (
                          <Typography variant="caption">
                            +{item.filenames.length - 2}
                          </Typography>
                        )}
                      </Box>
                    </Box>

                    {location.pathname === '/redactar' && (
                      <OpenIcon
                        fontSize="small"
                        color="action"
                      />
                    )}
                  </ListItemButton>

                  <Divider />
                </Box>
              );
            })}
          </List>

          {results.length > limit && (
            <Button
              fullWidth
              onClick={() => setLimit((previous) => previous + 40)}
              sx={{ mt: 1, textTransform: 'none' }}
            >
              Mostrar más resultados
            </Button>
          )}

          {activeSearch && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 2 }}
            >
              Los resultados se actualizan conforme Pixel Mail
              incorpora el historial de correos.
            </Typography>
          )}
    </>
  );

  // Pantalla normal de resultados.
  if (page) {
    return (
      <Box sx={{ width: '100%', minWidth: 0 }}>
        <Typography
          variant="h5"
          sx={{ fontWeight: 800, mb: 0.5 }}
        >
          Resultados de búsqueda
        </Typography>

        {query.trim() && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{
              mb: 2,
              overflowWrap: 'anywhere'
            }}
          >
            Búsqueda: {query}
          </Typography>
        )}

        <Box sx={{
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          p: { xs: 1, sm: 2 }
        }}>
          {renderResults}
        </Box>
      </Box>
    );
  }

  return (
    <>
      <Box
        component="form"
        onSubmit={(event) => {
          event.preventDefault();
          submitBasicSearch();
        }}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.3,
          px: 0.6,
          width: '100%',
          minWidth: 0,
          maxWidth: { xs: '100%', md: 380 },
          height: { xs: 40, md: 34 },
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'action.hover',
          borderRadius: { xs: '24px', md: '8px' },
          transition: 'border-color 150ms',
          '&:focus-within': {
            borderColor: 'primary.main'
          }
        }}
      >
        <IconButton
          type="submit"
          size="small"
          disabled={!user || !query.trim()}
          aria-label="Buscar"
          title="Buscar"
          sx={{ p: 0.4 }}
        >
          <SearchIcon sx={{ fontSize: 19 }} />
        </IconButton>

        <InputBase
          fullWidth
          disabled={!user}
          value={query}
          placeholder="Buscar correos..."
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          autoComplete="off"
          inputProps={{
            'aria-label': 'Buscar correos',
            enterKeyHint: 'search'
          }}
          sx={{
            flex: 1,
            minWidth: 0,
            fontSize: '13px'
          }}
        />

        {query && (
          <IconButton
            type="button"
            size="small"
            aria-label="Limpiar búsqueda"
            title="Limpiar búsqueda"
            onClick={() => setQuery('')}
            sx={{ p: 0.4 }}
          >
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        )}

        <IconButton
          type="button"
          size="small"
          disabled={!user}
          aria-label="Búsqueda avanzada"
          title="Búsqueda avanzada"
          onClick={openAdvancedSearch}
          sx={{ p: 0.4 }}
        >
          <FilterIcon sx={{ fontSize: 18 }} />
        </IconButton>
      </Box>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullScreen={mobile}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle sx={{ px: 2, py: 1.5 }}>
          <Box sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1
          }}>
            {showAdvanced
              ? <FilterIcon color="primary" />
              : <SearchIcon color="primary" />
            }

            <Typography sx={{ fontWeight: 700, flex: 1 }}>
              {showAdvanced
                ? 'Búsqueda avanzada'
                : 'Resultados de búsqueda'
              }
            </Typography>

            <IconButton
              onClick={() => setOpen(false)}
              aria-label="Cerrar buscador"
              size="small"
            >
              <CloseIcon />
            </IconButton>
          </Box>
        </DialogTitle>

        <DialogContent dividers sx={{
          p: { xs: 1.5, sm: 2 }
        }}>
          {renderResults}
        </DialogContent>
      </Dialog>
    </>
  );
}
