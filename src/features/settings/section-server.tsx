import { Download, ExternalLink, RefreshCw, RotateCw, ServerOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import { OPENHOP_DOWNLOAD_URL, OPENHOP_URL } from '@/features/settings/app-info';
import { CodeValue, FactList } from '@/features/settings/fact-list';
import { loadOpenhopPrefs, saveOpenhopPrefs, type OpenhopPrefs } from '@/features/settings/openhop';
import { Notice, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { restartWarning, serverFacts, streamFacts } from '@/features/settings/server-facts';
import { isDesktop, openExternal, openhopApi, type OpenhopStatus } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { restartApp } from '@/state/boot';
import { useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { ConfirmDialog } from '@/ui/dialog';
import { Switch } from '@/ui/field';
import { EmptyState } from '@/ui/states';

/** Section « Serveur OpenCode » : l'état de la connexion, ce qu'on sait du serveur, et sa relance. */
export function ServerSection() {
  const boot = useAppStore((state) => state.boot);
  const stream = useAppStore((state) => state.stream);
  const reportError = useAppStore((state) => state.reportError);
  // Un nombre, pas la table elle-même : le sélecteur doit rendre une valeur stable.
  const busyCount = useSessionStore((state) => Object.keys(state.busy).length);
  const [confirming, setConfirming] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [openhopPrefs, setOpenhopPrefs] = useState<OpenhopPrefs>(() => loadOpenhopPrefs());
  const [openhopStatus, setOpenhopStatus] = useState<OpenhopStatus | null>(null);
  const [openhopBusy, setOpenhopBusy] = useState(false);

  useEffect(() => {
    if (!isDesktop()) return undefined;
    let alive = true;
    openhopApi
      .status()
      .then((next) => {
        if (alive) setOpenhopStatus(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const status = streamFacts(stream);
  const facts = boot.phase === 'ready' ? serverFacts(boot.info, boot.cliPath) : [];

  const restart = (): void => {
    setConfirming(false);
    setRestarting(true);
    restartApp()
      .catch((error: unknown) => reportError('Le redémarrage du serveur a échoué', error))
      .finally(() => setRestarting(false));
  };

  const openOpenhop = (url: string): void => {
    openExternal(url).catch((error: unknown) => reportError('Impossible d’ouvrir openhop', error));
  };

  // Activer/coupe le routage par WARP puis redémarre le serveur : c'est au lancement
  // qu'il reçoit (ou non) les variables de proxy. En cas d'échec, le réglage revient en arrière.
  const applyOpenhopEnabled = (enabled: boolean): void => {
    setOpenhopBusy(true);
    const next = { ...openhopPrefs, enabled };
    setOpenhopPrefs(next);
    saveOpenhopPrefs(next);
    openhopApi
      .setEnabled(enabled)
      .then((status) => {
        setOpenhopStatus(status);
        return restartApp();
      })
      .catch((error: unknown) => {
        const reverted = { ...next, enabled: false };
        setOpenhopPrefs(reverted);
        saveOpenhopPrefs(reverted);
        reportError(enabled ? 'openhop : activation impossible' : 'openhop : désactivation impossible', error);
      })
      .finally(() => setOpenhopBusy(false));
  };

  const setOpenhopAutoContinue = (autoContinue: boolean): void => {
    const next = { ...openhopPrefs, autoContinue };
    setOpenhopPrefs(next);
    saveOpenhopPrefs(next);
  };

  const hopNow = (): void => {
    setOpenhopBusy(true);
    const wasEnabled = openhopPrefs.enabled;
    openhopApi
      .hop()
      .then((status) => {
        setOpenhopStatus(status);
        // Le pivot arme le proxy pour le prochain lancement du serveur, comme l'activation.
        setOpenhopPrefs((previous) => {
          const next = { ...previous, enabled: true };
          saveOpenhopPrefs(next);
          return next;
        });
        // Serveur déjà lancé sans proxy : il faut le relancer pour qu'il en hérite.
        return wasEnabled ? undefined : restartApp();
      })
      .catch((error: unknown) => reportError('openhop : changement d’adresse échoué', error))
      .finally(() => setOpenhopBusy(false));
  };

  const openhopDetail = !isDesktop()
    ? 'Disponible uniquement dans l’application Windows.'
    : openhopStatus === null
      ? 'Vérification de Cloudflare WARP…'
      : !openhopStatus.found
        ? 'warp-cli introuvable : installez l’application gratuite « 1.1.1.1 » de Cloudflare — sans elle, pas de rotation.'
        : openhopStatus.connected
          ? `WARP connecté${openhopStatus.mode ? ` (mode ${openhopStatus.mode})` : ''} — quand openhop est activé, le serveur OpenCode sort par 127.0.0.1:${openhopStatus.proxyPort}.`
          : `WARP installé mais déconnecté (mode ${openhopStatus.mode ?? 'inconnu'}) — « Changer d’adresse » le reconnectera en proxy local.`;

  return (
    <SectionPage
      title="Serveur OpenCode"
      lead="Lutin pilote un serveur OpenCode qui tourne sur votre machine. Voici ce qu’il en sait."
    >
      <SettingsGroup title="Connexion">
        <div className="settings-card settings-status">
          <LutinSprite mood={status.mood} scale={4} />
          <div className="settings-status-text" role="status">
            <p className="settings-status-title">{status.title}</p>
            <p className="settings-status-detail">{status.detail}</p>
          </div>
          <Scanner mode={status.scanner.mode} tone={status.scanner.tone} />
        </div>
      </SettingsGroup>

      <SettingsGroup title="Détails">
        {facts.length > 0 ? (
          <FactList facts={facts.map((fact) => ({ id: fact.id, term: fact.term, value: <CodeValue values={fact.values} /> }))} />
        ) : (
          <div className="settings-card">
            <EmptyState
              compact
              icon={<ServerOff />}
              title="Aucune information"
              description="Le serveur n’a rien communiqué sur lui-même."
            />
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title="Redémarrage">
        <div className="settings-card settings-action">
          <div className="settings-action-text">
            <p className="settings-action-title">Repartir d’un serveur neuf</p>
            <p className="settings-action-detail">
              Relance OpenCode, puis recharge les conversations. Utile quand l’agent ne répond plus.
            </p>
            {busyCount > 0 ? (
              <p className="settings-action-detail" data-tone="warn">
                L’agent travaille en ce moment : sa réponse sera interrompue.
              </p>
            ) : null}
          </div>
          <Button
            icon={<RotateCw />}
            busy={restarting}
            onClick={() => {
              if (busyCount > 0) setConfirming(true);
              else restart();
            }}
          >
            Redémarrer le serveur
          </Button>
        </div>
        {isDesktop() ? null : (
          <Notice>
            Mode navigateur : le serveur est lancé à la main. Ici, ce bouton rétablit seulement la connexion.
          </Notice>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="openhop intégré"
        hint="Nouvelle adresse IP via Cloudflare WARP quand la limite gratuite d’OpenCode apparaît. Seul le serveur OpenCode est routé ; le reste du PC garde sa connexion normale. Activer bascule WARP en proxy local — pour revenir au tunnel complet, remettez-le dans l’application WARP."
      >
        <div className="settings-card settings-action">
          <div className="settings-action-text">
            <p className="settings-action-title">Limite gratuite : pivoter l’adresse IP</p>
            <p className="settings-action-detail">{openhopDetail}</p>
            {busyCount > 0 ? (
              <p className="settings-action-detail" data-tone="warn">
                L’agent travaille en ce moment : activer ou couper redémarre le serveur et interrompra sa réponse.
              </p>
            ) : null}
          </div>
          <Button
            icon={<RefreshCw />}
            busy={openhopBusy}
            disabled={!isDesktop() || openhopStatus?.found === false}
            onClick={hopNow}
          >
            Changer d’adresse
          </Button>
        </div>
        <Switch checked={openhopPrefs.enabled} disabled={!isDesktop() || openhopBusy} onChange={applyOpenhopEnabled}>
          Activer openhop (redémarre le serveur OpenCode)
        </Switch>
        <Switch
          checked={openhopPrefs.autoContinue}
          disabled={!openhopPrefs.enabled || openhopBusy}
          onChange={setOpenhopAutoContinue}
        >
          Envoyer « continue » automatiquement quand la limite apparaît
        </Switch>
      </SettingsGroup>

      <SettingsGroup title="openhop (externe)">
        <div className="settings-card settings-action">
          <div className="settings-action-text">
            <p className="settings-action-title">La version externe complète</p>
            <p className="settings-action-detail">
              Tray, Tor et proxys personnels : l’application openhop indépendante, gratuite et open source.
              L’exe n’est pas signé, Windows peut donc afficher un avertissement au premier lancement.
            </p>
          </div>
          <Button icon={<ExternalLink />} onClick={() => openOpenhop(OPENHOP_URL)}>
            Ouvrir openhop.cfd
          </Button>
          <Button icon={<Download />} variant="primary" onClick={() => openOpenhop(OPENHOP_DOWNLOAD_URL)}>
            Télécharger openhop.exe
          </Button>
        </div>
      </SettingsGroup>

      <ConfirmDialog
        open={confirming}
        title="Redémarrer le serveur ?"
        message={restartWarning(busyCount)}
        confirmLabel="Redémarrer"
        danger
        onConfirm={restart}
        onCancel={() => setConfirming(false)}
      />
    </SectionPage>
  );
}
