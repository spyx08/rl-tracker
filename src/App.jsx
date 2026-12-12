import { useEffect, useRef, useState } from 'react';
import { GameProvider, useGame } from './context/GameContext.jsx';
import Header from './components/Header.jsx';
import AnimationOverlay from './components/AnimationOverlay.jsx';
import SessionPanel from './components/SessionPanel.jsx';
import LivePanel from './components/LivePanel.jsx';
import DraggablePanel from './components/DraggablePanel.jsx';
import PanelManager from './components/PanelManager.jsx';
import AccountPicker from './components/AccountPicker.jsx';
import Snackbar from './components/Snackbar.jsx';

const DEFAULT_PANELS = { hud: true, session: true, live: true };
const POS_KEYS = ['hud', 'session', 'live', 'manager'];

function loadPanelConfig() {
  try {
    const stored = localStorage.getItem('panel-config');
    return stored ? { ...DEFAULT_PANELS, ...JSON.parse(stored) } : DEFAULT_PANELS;
  } catch {
    return DEFAULT_PANELS;
  }
}

// Sans UpdateState depuis ce délai, on considère qu'on n'est plus en partie
// (filet de sécurité si MatchDestroyed n'arrive jamais, ex. jeu fermé)
const MATCH_IDLE_MS = 5000;

// ── Click-through ────────────────────────────────────────────────────────────
// Hors partie : l'overlay capte la souris uniquement au survol d'un panneau.
// En partie (match, freeplay, podium) : l'overlay est TOTALEMENT transparent
// aux clics, même au-dessus d'un panneau — un clic accidentel va au jeu.
// Le mode édition reste prioritaire (géré par le main process via setEditMode).
function ClickThroughController({ editMode }) {
  const { state } = useGame();
  const [inMatch, setInMatch] = useState(false);
  const clickThroughRef = useRef(true);

  // Chaque UpdateState (plusieurs par seconde en partie) crée un nouveau
  // tableau livePlayers → relance le minuteur d'inactivité
  const livePlayers = state.livePlayers;
  useEffect(() => {
    if (livePlayers.length === 0) {
      setInMatch(false);
      return;
    }
    setInMatch(true);
    const t = setTimeout(() => setInMatch(false), MATCH_IDLE_MS);
    return () => clearTimeout(t);
  }, [livePlayers]);

  useEffect(() => {
    if (editMode) {
      // En sortant du mode édition, le main process repasse en click-through
      clickThroughRef.current = true;
      return;
    }

    const apply = (enabled) => {
      if (enabled === clickThroughRef.current) return;
      clickThroughRef.current = enabled;
      window.electronAPI?.setClickThrough(enabled);
    };

    if (inMatch) {
      apply(true);
      return;
    }

    const onMove = (e) => {
      apply(!e.target.closest('.draggable-panel, .panel-manager, .account-picker'));
    };

    document.addEventListener('mousemove', onMove);
    return () => document.removeEventListener('mousemove', onMove);
  }, [editMode, inMatch]);

  return null;
}

export default function App() {
  const [panels, setPanels]         = useState(loadPanelConfig);
  const [editMode, setEditMode]     = useState(false);
  const [layoutKey, setLayoutKey]   = useState(0);
  const [updateInfo, setUpdateInfo] = useState(null);
  // Incrémenté à chaque ouverture du menu ⚙ — re-déclenche l'AccountPicker
  // si aucun compte n'est encore sélectionné
  const [menuOpenCount, setMenuOpenCount] = useState(0);
  const [animTheme, setAnimTheme]   = useState(
    () => localStorage.getItem('rl_anim_theme') ?? 'neon'
  );

  const changeAnimTheme = (theme) => {
    setAnimTheme(theme);
    localStorage.setItem('rl_anim_theme', theme);
  };

  // ── Écouter les événements de mise à jour depuis le main process ──────────
  useEffect(() => {
    const cleanup = window.electronAPI?.onUpdateStatus((data) => setUpdateInfo(data));
    return () => cleanup?.();
  }, []);

  // ── Edit mode: tell the main process to fully disable click-through ──────
  // This ensures mousedown/mouseup reach the renderer during drag, with no
  // race conditions. The game loses mouse input while editing layout — acceptable.
  useEffect(() => {
    window.electronAPI?.setEditMode(editMode);
  }, [editMode]);

  // ── Panel visibility ──────────────────────────────────────────────────────
  const togglePanel = (id) => {
    setPanels((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      localStorage.setItem('panel-config', JSON.stringify(next));
      return next;
    });
  };

  // ── Reset layout ──────────────────────────────────────────────────────────
  const resetLayout = () => {
    POS_KEYS.forEach(id => localStorage.removeItem(`panel-pos-${id}`));
    localStorage.removeItem('panel-config');
    setPanels(DEFAULT_PANELS);
    setLayoutKey(k => k + 1);
  };

  return (
    <GameProvider>
      <ClickThroughController editMode={editMode} />
      <AnimationOverlay theme={animTheme} />

      {panels.hud && (
        <DraggablePanel key={`hud-${layoutKey}`} panelId="hud" title="HUD"
          defaultPos={{ x: 20, y: 20 }} editMode={editMode}
          onHide={() => togglePanel('hud')}>
          <Header />
        </DraggablePanel>
      )}

      {panels.session && (
        <DraggablePanel key={`session-${layoutKey}`} panelId="session" title="Session Stats"
          defaultPos={{ x: 20, y: 95 }} editMode={editMode}
          onHide={() => togglePanel('session')}>
          <SessionPanel />
        </DraggablePanel>
      )}

      {panels.live && (
        <DraggablePanel key={`live-${layoutKey}`} panelId="live" title="Live Game"
          defaultPos={{ x: 20, y: 250 }} editMode={editMode}
          onHide={() => togglePanel('live')}>
          <LivePanel />
        </DraggablePanel>
      )}

      <AccountPicker reopenSignal={menuOpenCount} />

      <Snackbar />

      <PanelManager
        key={`manager-${layoutKey}`}
        panels={panels}
        onToggle={togglePanel}
        editMode={editMode}
        onToggleEdit={() => setEditMode(v => !v)}
        onReset={resetLayout}
        updateInfo={updateInfo}
        animTheme={animTheme}
        onChangeAnimTheme={changeAnimTheme}
        onMenuOpen={() => setMenuOpenCount(c => c + 1)}
      />
    </GameProvider>
  );
}
