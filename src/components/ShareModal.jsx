import { useState, useEffect } from "react";
import {
  exportPublicKey, importPublicKey,
  deriveSharedSecret, wrapAESKey,
  getECDHKeyPair, getDocumentKey,
} from "../utils/encryption";
import {
  shareDocumentOnChain,
  updateAccessOnChain,
  revokeAccessOnChain,
  getShareHistory,
  ACCESS_LEVEL,
  ACCESS_LEVEL_LABEL,
} from "../utils/contract";
import { format } from "date-fns";

const LEVEL_CONFIG = {
  [ACCESS_LEVEL.VIEW]: {
    label: "View Only",
    desc: "Can read the document. Cannot save edits.",
    color: "#0D9488",
    bg: "#EDFAF8",
    border: "#A7DDD9",
    icon: "👁️",
  },
  [ACCESS_LEVEL.EDIT]: {
    label: "Can Edit",
    desc: "Can read and save changes to the document.",
    color: "#7C3AED",
    bg: "#F3EFFF",
    border: "#CEC0F5",
    icon: "✏️",
  },
};

export default function ShareModal({ doc, walletAddress, onClose, onShared }) {
  const [tab,            setTab]            = useState("new");   // new | manage
  const [recipient,      setRecipient]      = useState("");
  const [recipientPubKey,setRecipientPubKey]= useState("");
  const [selectedLevel,  setSelectedLevel]  = useState(ACCESS_LEVEL.VIEW);
  const [myPubKey,       setMyPubKey]       = useState(null);
  const [step,           setStep]           = useState("input"); // input | sharing | done | error
  const [txHash,         setTxHash]         = useState(null);
  const [error,          setError]          = useState(null);
  const [shareHistory,   setShareHistory]   = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [managingAddr,   setManagingAddr]   = useState(null);
  const [manageAction,   setManageAction]   = useState(null); // "update" | "revoke"

  useEffect(() => {
    if (tab === "manage") loadHistory();
  }, [tab]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const h = await getShareHistory(doc.id);
      setShareHistory(h);
    } catch (err) {
      setError("Failed to load share history: " + err.message);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleShowMyKey = async () => {
    try {
      const kp  = getECDHKeyPair(walletAddress);
      if (!kp)  throw new Error("ECDH key pair not found. Please reconnect.");
      const pub = await exportPublicKey(kp.publicKey);
      setMyPubKey(pub);
    } catch (err) { setError(err.message); }
  };

  const handleShare = async () => {
    if (!recipient || !recipientPubKey) {
      setError("Please provide the recipient's wallet address and ECDH public key.");
      return;
    }
    setStep("sharing");
    setError(null);
    try {
      const kp          = getECDHKeyPair(walletAddress);
      if (!kp)          throw new Error("Session key pair not found. Reconnect wallet.");
      const recipPub    = await importPublicKey(recipientPubKey.trim());
      const sharedSec   = await deriveSharedSecret(kp.privateKey, recipPub);
      const aesKey      = getDocumentKey(doc.id);
      if (!aesKey)      throw new Error("Document key not in session. Please open the document first.");
      const wrappedKey  = await wrapAESKey(aesKey, sharedSec);
      const { txHash: hash } = await shareDocumentOnChain(doc.id, recipient.trim(), wrappedKey, selectedLevel);
      setTxHash(hash);
      setStep("done");
      if (onShared) onShared(hash);
    } catch (err) {
      setError(err.message);
      setStep("error");
    }
  };

  const handleUpdateAccess = async (recipAddr, newLevel) => {
    setManagingAddr(recipAddr);
    setManageAction("update");
    try {
      await updateAccessOnChain(doc.id, recipAddr, newLevel);
      await loadHistory();
    } catch (err) { setError("Update failed: " + err.message); }
    setManagingAddr(null);
    setManageAction(null);
  };

  const handleRevoke = async (recipAddr) => {
    if (!window.confirm(`Revoke all access for ${recipAddr.slice(0, 10)}...?`)) return;
    setManagingAddr(recipAddr);
    setManageAction("revoke");
    try {
      await revokeAccessOnChain(doc.id, recipAddr);
      await loadHistory();
    } catch (err) { setError("Revoke failed: " + err.message); }
    setManagingAddr(null);
    setManageAction(null);
  };

  return (
    <div style={s.overlay} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={s.modal}>

        {/* Header */}
        <div style={s.header}>
          <div>
            <div style={s.headerTitle}>Share Document</div>
            <div style={s.headerDoc}>{doc.title || "Untitled"} &nbsp;·&nbsp; #{doc.id}</div>
          </div>
          <button style={s.closeBtn} onClick={onClose}>✕</button>
        </div>

        {/* Tabs */}
        <div style={s.tabs}>
          {["new", "manage"].map(t => (
            <button key={t} style={{ ...s.tab, ...(tab === t ? s.tabActive : {}) }} onClick={() => setTab(t)}>
              {t === "new" ? "Share with someone" : "Manage access"}
            </button>
          ))}
        </div>

        {/* ── NEW SHARE TAB ── */}
        {tab === "new" && (
          <div style={s.body}>

            {step === "input" && (
              <>
                {/* Access level selector */}
                <div style={s.fieldGroup}>
                  <div style={s.fieldLabel}>Access Level</div>
                  <div style={s.levelGrid}>
                    {[ACCESS_LEVEL.VIEW, ACCESS_LEVEL.EDIT].map(lvl => {
                      const cfg = LEVEL_CONFIG[lvl];
                      const sel = selectedLevel === lvl;
                      return (
                        <div
                          key={lvl}
                          style={{
                            ...s.levelCard,
                            borderColor: sel ? cfg.color : "#E2E6ED",
                            background:  sel ? cfg.bg    : "#fff",
                            boxShadow:   sel ? `0 0 0 2px ${cfg.color}22` : "none",
                          }}
                          onClick={() => setSelectedLevel(lvl)}
                        >
                          <div style={s.levelCardTop}>
                            <span style={s.levelIcon}>{cfg.icon}</span>
                            <div style={{ ...s.levelBadge, background: cfg.bg, color: cfg.color, borderColor: cfg.border }}>
                              {cfg.label}
                            </div>
                            <div style={{ ...s.levelRadio, borderColor: sel ? cfg.color : "#CBD5E1", background: sel ? cfg.color : "transparent" }} />
                          </div>
                          <div style={s.levelDesc}>{cfg.desc}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Recipient address */}
                <div style={s.fieldGroup}>
                  <label style={s.fieldLabel}>Recipient Wallet Address</label>
                  <input
                    style={s.input}
                    value={recipient}
                    onChange={e => setRecipient(e.target.value)}
                    placeholder="0x..."
                    spellCheck={false}
                  />
                </div>

                {/* Recipient public key */}
                <div style={s.fieldGroup}>
                  <label style={s.fieldLabel}>
                    Recipient ECDH Public Key
                    <span style={s.fieldHint}> — ask them to copy from their Fortidocs session</span>
                  </label>
                  <textarea
                    style={s.textarea}
                    value={recipientPubKey}
                    onChange={e => setRecipientPubKey(e.target.value)}
                    placeholder="Base64 encoded P-256 public key…"
                    rows={3}
                  />
                </div>

                {/* My public key */}
                <div style={s.myKeyBox}>
                  <div style={s.myKeyTitle}>Your ECDH Public Key <span style={s.fieldHint}>(share with recipient)</span></div>
                  {myPubKey ? (
                    <div style={s.myKeyRow}>
                      <span style={s.myKeyText}>{myPubKey.slice(0, 56)}…</span>
                      <button style={s.copyBtn} onClick={() => navigator.clipboard.writeText(myPubKey)}>Copy</button>
                    </div>
                  ) : (
                    <button style={s.genKeyBtn} onClick={handleShowMyKey}>Show My Public Key</button>
                  )}
                </div>

                {error && <div style={s.errorBox}>{error}</div>}

                <div style={s.actions}>
                  <button style={s.cancelBtn} onClick={onClose}>Cancel</button>
                  <button
                    style={{ ...s.primaryBtn, background: LEVEL_CONFIG[selectedLevel].color }}
                    onClick={handleShare}
                    disabled={!recipient || !recipientPubKey}
                  >
                    {LEVEL_CONFIG[selectedLevel].icon} &nbsp;Share with {LEVEL_CONFIG[selectedLevel].label}
                  </button>
                </div>
              </>
            )}

            {step === "sharing" && (
              <div style={s.center}>
                <div style={s.spinner} />
                <div style={s.centreTitle}>Processing Share</div>
                <div style={s.centreSteps}>
                  <div style={s.centreStep}>✓ Deriving ECDH shared secret</div>
                  <div style={s.centreStep}>✓ Wrapping AES-256 document key</div>
                  <div style={{ ...s.centreStep, color: "#DC6B1A" }}>⏳ Recording on blockchain…</div>
                </div>
              </div>
            )}

            {step === "done" && (
              <div style={s.center}>
                <div style={s.successIcon}>✓</div>
                <div style={s.centreTitle}>Document Shared</div>
                <div style={s.centreText}>
                  Access level <strong>{LEVEL_CONFIG[selectedLevel].label}</strong> granted to{" "}
                  {recipient.slice(0, 10)}…{recipient.slice(-6)}. Recorded permanently on-chain.
                </div>
                <div style={s.txRow}>
                  <span style={s.txLabel}>TX</span>
                  <a href={`https://mumbai.polygonscan.com/tx/${txHash}`} target="_blank" rel="noreferrer" style={s.txLink}>
                    {txHash?.slice(0, 20)}…{txHash?.slice(-6)} ↗
                  </a>
                </div>
                <button style={s.doneBtn} onClick={() => { setStep("input"); setTab("manage"); }}>View Access List</button>
              </div>
            )}

            {step === "error" && (
              <div style={s.center}>
                <div style={s.errorIcon}>✕</div>
                <div style={s.centreTitle} style={{ color: "#DC2626" }}>Share Failed</div>
                <div style={s.centreText}>{error}</div>
                <button style={s.cancelBtn} onClick={() => setStep("input")}>Try Again</button>
              </div>
            )}
          </div>
        )}

        {/* ── MANAGE TAB ── */}
        {tab === "manage" && (
          <div style={s.body}>
            {error && <div style={s.errorBox}>{error}</div>}

            {historyLoading ? (
              <div style={s.center}><div style={s.spinner} /><div style={s.centreTitle}>Loading…</div></div>
            ) : shareHistory.length === 0 ? (
              <div style={s.emptyState}>
                <div style={s.emptyIcon}>🔒</div>
                <div style={s.emptyTitle}>No one has been given access yet.</div>
                <button style={s.genKeyBtn} onClick={() => setTab("new")}>Share this document</button>
              </div>
            ) : (
              <div style={s.shareList}>
                <div style={s.shareListHeader}>
                  <span>{shareHistory.filter(h => h.active).length} active</span>
                  <span>·</span>
                  <span>{shareHistory.length} total</span>
                </div>

                {shareHistory.map((entry, i) => {
                  const cfg       = LEVEL_CONFIG[entry.level] || LEVEL_CONFIG[ACCESS_LEVEL.VIEW];
                  const isManaging = managingAddr === entry.recipient;

                  return (
                    <div key={i} style={{ ...s.shareRow, opacity: entry.active ? 1 : 0.45 }}>
                      <div style={s.shareRowLeft}>
                        <div style={s.shareAddr}>
                          {entry.recipient.slice(0, 8)}…{entry.recipient.slice(-6)}
                        </div>
                        <div style={s.shareDate}>Since {format(entry.sharedAt, "MMM d, yyyy")}</div>
                      </div>

                      <div style={s.shareRowRight}>
                        {entry.active ? (
                          <>
                            <span style={{ ...s.levelBadgeSmall, background: cfg.bg, color: cfg.color, borderColor: cfg.border }}>
                              {cfg.icon} {cfg.label}
                            </span>

                            {/* Toggle level */}
                            <button
                              style={s.actionBtn}
                              disabled={isManaging}
                              onClick={() => handleUpdateAccess(
                                entry.recipient,
                                entry.level === ACCESS_LEVEL.VIEW ? ACCESS_LEVEL.EDIT : ACCESS_LEVEL.VIEW
                              )}
                              title={entry.level === ACCESS_LEVEL.VIEW ? "Upgrade to Edit" : "Downgrade to View"}
                            >
                              {isManaging && manageAction === "update" ? "…" : (
                                entry.level === ACCESS_LEVEL.VIEW ? "↑ Grant Edit" : "↓ Set View Only"
                              )}
                            </button>

                            {/* Revoke */}
                            <button
                              style={{ ...s.actionBtn, ...s.revokeBtn }}
                              disabled={isManaging}
                              onClick={() => handleRevoke(entry.recipient)}
                            >
                              {isManaging && manageAction === "revoke" ? "…" : "Revoke"}
                            </button>
                          </>
                        ) : (
                          <span style={s.revokedBadge}>Revoked</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
}

const s = {
  overlay:   { position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",backdropFilter:"blur(4px)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:1000,fontFamily:"'Inter',sans-serif" },
  modal:     { width:560,maxWidth:"95vw",background:"#fff",borderRadius:10,boxShadow:"0 20px 60px rgba(0,0,0,0.18)",overflow:"hidden",display:"flex",flexDirection:"column",maxHeight:"90vh" },
  header:    { display:"flex",justifyContent:"space-between",alignItems:"flex-start",padding:"20px 24px",borderBottom:"1px solid #E2E6ED" },
  headerTitle:{ fontSize:15,fontWeight:700,color:"#1A2130",letterSpacing:"-0.01em" },
  headerDoc: { fontSize:11,color:"#8B95A5",marginTop:3 },
  closeBtn:  { background:"none",border:"none",fontSize:16,color:"#8B95A5",cursor:"pointer",padding:0 },
  tabs:      { display:"flex",borderBottom:"1px solid #E2E6ED",background:"#F8F9FB" },
  tab:       { flex:1,padding:"10px 0",background:"none",border:"none",borderBottom:"2px solid transparent",fontSize:12,fontWeight:600,color:"#8B95A5",cursor:"pointer",fontFamily:"inherit",letterSpacing:"0.02em",transition:"color 0.15s" },
  tabActive: { color:"#7C3AED",borderBottomColor:"#7C3AED",background:"#fff" },
  body:      { padding:"20px 24px",overflowY:"auto" },

  fieldGroup:{ marginBottom:18 },
  fieldLabel:{ display:"block",fontSize:11,fontWeight:600,letterSpacing:"0.06em",textTransform:"uppercase",color:"#5A6478",marginBottom:7 },
  fieldHint: { textTransform:"none",letterSpacing:"0",fontWeight:400,color:"#8B95A5" },
  input:     { width:"100%",padding:"9px 12px",border:"1px solid #E2E6ED",borderRadius:6,fontSize:12,fontFamily:"'JetBrains Mono',monospace",color:"#1A2130",outline:"none",boxSizing:"border-box" },
  textarea:  { width:"100%",padding:"9px 12px",border:"1px solid #E2E6ED",borderRadius:6,fontSize:11,fontFamily:"'JetBrains Mono',monospace",color:"#1A2130",outline:"none",resize:"vertical",boxSizing:"border-box" },

  levelGrid: { display:"grid",gridTemplateColumns:"1fr 1fr",gap:10 },
  levelCard: { padding:"12px 14px",border:"2px solid",borderRadius:8,cursor:"pointer",transition:"all 0.15s" },
  levelCardTop:{ display:"flex",alignItems:"center",gap:8,marginBottom:6 },
  levelIcon: { fontSize:16 },
  levelBadge:{ padding:"2px 8px",border:"1px solid",borderRadius:4,fontSize:10,fontWeight:700,letterSpacing:"0.06em" },
  levelRadio:{ marginLeft:"auto",width:14,height:14,borderRadius:"50%",border:"2px solid",transition:"all 0.15s" },
  levelDesc: { fontSize:11,color:"#5A6478",lineHeight:1.4 },

  myKeyBox:  { background:"#F8F9FB",border:"1px solid #E2E6ED",borderRadius:6,padding:"12px 14px",marginBottom:18 },
  myKeyTitle:{ fontSize:11,fontWeight:600,color:"#5A6478",letterSpacing:"0.05em",textTransform:"uppercase",marginBottom:8 },
  myKeyRow:  { display:"flex",alignItems:"center",gap:10 },
  myKeyText: { fontSize:10,color:"#7C3AED",fontFamily:"'JetBrains Mono',monospace",flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap" },
  copyBtn:   { padding:"4px 10px",background:"none",border:"1px solid #CEC0F5",color:"#7C3AED",borderRadius:4,fontSize:10,cursor:"pointer",fontFamily:"inherit",flexShrink:0 },
  genKeyBtn: { padding:"7px 14px",background:"none",border:"1px solid #E2E6ED",color:"#5A6478",borderRadius:4,fontSize:11,cursor:"pointer",fontFamily:"inherit" },

  errorBox:  { background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:6,padding:"10px 14px",fontSize:11,color:"#DC2626",marginBottom:16 },
  actions:   { display:"flex",gap:10,justifyContent:"flex-end",marginTop:4 },
  cancelBtn: { padding:"9px 18px",background:"none",border:"1px solid #E2E6ED",color:"#5A6478",borderRadius:6,fontSize:12,cursor:"pointer",fontFamily:"inherit" },
  primaryBtn:{ padding:"9px 20px",border:"none",color:"#fff",borderRadius:6,fontSize:12,fontWeight:600,cursor:"pointer",fontFamily:"inherit",display:"flex",alignItems:"center",gap:6 },
  doneBtn:   { padding:"9px 20px",background:"#7C3AED",border:"none",color:"#fff",borderRadius:6,fontSize:12,fontWeight:600,cursor:"pointer",fontFamily:"inherit" },

  center:     { display:"flex",flexDirection:"column",alignItems:"center",gap:12,padding:"32px 0" },
  spinner:    { width:36,height:36,border:"3px solid #E2E6ED",borderTopColor:"#7C3AED",borderRadius:"50%",animation:"spin 0.8s linear infinite" },
  centreTitle:{ fontSize:15,fontWeight:700,color:"#1A2130" },
  centreText: { fontSize:12,color:"#5A6478",textAlign:"center",maxWidth:360,lineHeight:1.6 },
  centreSteps:{ display:"flex",flexDirection:"column",gap:6,alignSelf:"flex-start" },
  centreStep: { fontSize:11,color:"#0D9488" },
  successIcon:{ width:44,height:44,borderRadius:"50%",background:"#EDFAF8",border:"2px solid #0D9488",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,color:"#0D9488" },
  errorIcon:  { width:44,height:44,borderRadius:"50%",background:"#FEF2F2",border:"2px solid #DC2626",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,color:"#DC2626" },
  txRow:      { display:"flex",alignItems:"center",gap:8,padding:"7px 12px",background:"#F8F9FB",border:"1px solid #E2E6ED",borderRadius:6 },
  txLabel:    { fontSize:9,fontWeight:700,letterSpacing:"0.1em",textTransform:"uppercase",color:"#8B95A5" },
  txLink:     { fontSize:11,color:"#7C3AED",fontFamily:"'JetBrains Mono',monospace",textDecoration:"none" },

  emptyState: { display:"flex",flexDirection:"column",alignItems:"center",gap:10,padding:"40px 0" },
  emptyIcon:  { fontSize:32 },
  emptyTitle: { fontSize:13,color:"#5A6478" },

  shareList:  { display:"flex",flexDirection:"column",gap:0 },
  shareListHeader:{ display:"flex",gap:6,fontSize:11,color:"#8B95A5",marginBottom:10 },
  shareRow:   { display:"flex",alignItems:"center",justifyContent:"space-between",padding:"12px 0",borderBottom:"1px solid #F1F3F6" },
  shareRowLeft:{ display:"flex",flexDirection:"column",gap:3 },
  shareAddr:  { fontSize:12,fontFamily:"'JetBrains Mono',monospace",color:"#1A2130",fontWeight:500 },
  shareDate:  { fontSize:10,color:"#8B95A5" },
  shareRowRight:{ display:"flex",alignItems:"center",gap:8 },
  levelBadgeSmall:{ padding:"2px 8px",border:"1px solid",borderRadius:4,fontSize:10,fontWeight:700 },
  actionBtn:  { padding:"5px 10px",background:"#F8F9FB",border:"1px solid #E2E6ED",color:"#5A6478",borderRadius:5,fontSize:11,cursor:"pointer",fontFamily:"inherit" },
  revokeBtn:  { color:"#DC2626",borderColor:"#FECACA",background:"#FEF2F2" },
  revokedBadge:{ padding:"2px 8px",background:"#F1F3F6",color:"#8B95A5",borderRadius:4,fontSize:10,fontWeight:600 },
};
