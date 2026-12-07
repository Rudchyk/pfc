'use client';

import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

type InstallPrompt = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

function standalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function subscribeStandalone(listener: () => void) {
  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function InstallApp() {
  const installedMode = useSyncExternalStore(subscribeStandalone, standalone, () => false);
  const promptRef = useRef<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      promptRef.current = event as InstallPrompt;
    };
    const onInstalled = () => {
      promptRef.current = null;
      setInstalled(true);
      setOpen(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // No worker in development; no registration on an insecure origin.
    if (
      process.env.NODE_ENV === 'production' &&
      window.isSecureContext &&
      'serviceWorker' in navigator
    ) {
      void navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => {
          // Installation support is optional; keep the web application functional.
        });
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    const event = promptRef.current;
    if (!event) {
      setOpen(true);
      return;
    }
    promptRef.current = null; // Native prompts are single-use.
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === 'accepted') setInstalled(true);
    } catch {
      setOpen(true);
    }
  };

  if (installed || installedMode) return null;
  return (
    <>
      <Button onClick={() => void install()} sx={{ display: 'block', mx: 'auto', minHeight: 44 }}>
        Встановити застосунок
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="pwa-install-title"
      >
        <DialogTitle id="pwa-install-title">Встановлення PFC</DialogTitle>
        <DialogContent>
          <DialogContentText>
            iPhone або iPad: відкрийте сайт у Safari, натисніть «Поділитися», виберіть «На
            початковий екран» та підтвердьте додавання.
          </DialogContentText>
          <DialogContentText sx={{ mt: 2 }}>
            Android або комп’ютер: відкрийте меню браузера та виберіть «Встановити застосунок» або
            «Додати на головний екран», якщо ця дія доступна.
          </DialogContentText>
          <DialogContentText sx={{ mt: 2 }}>
            Потрібен HTTPS або локальний localhost. Якщо браузер не підтримує встановлення,
            користуйтеся сайтом як звичайно.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Закрити</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
