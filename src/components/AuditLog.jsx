import { useState, useEffect } from "react";
import { getDocumentTransactions, getExplorerURL, ACCESS_LEVEL_LABEL } from "../utils/contract";
import { format } from "date-fns";

const ACTION_CONFIG = {
  CREATED:        { color:"#0F6FEB", bg:"#EEF5FF",  icon:"✦", label:"Created"        },
  EDITED:         { color:"#D97706", bg:"#FFFBEB",  icon:"✎", label:"Edited"          },
  SHARED:         { color:"#7C3AED", bg:"#F3EFFF",  icon:"⇉", label:"Shared"          },
  ACCESSED:       { color:"#0D9488", bg:"#EDFAF8",  icon:"◉", label:"Accessed"        },
  ACCESS_REVOKED: { color:"#DC2626", bg:"#FEF2F2",  icon:"✕", label:"Access Revoked"  },
  ACCESS_UPDATED: { color:"#5A6478", bg:"#F1F5F9",  icon:"↕", label:"Access Updated"  },
};

const FILTERS = ["ALL", "CREATED", "EDITED", "SHARED", "ACCESSED", "ACCESS_REVOKED", "ACCESS_UPDATED"];

export default function AuditLog({ doc, walletAddress, onClose }) {
  const [transactions, setTransactions] = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState(null);
  const [filter,       setFilter]       = useState("ALL");

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const txs = await getDocumentTransactions(doc.id);
        setTransactions(txs.sort((a, b) => b.timestamp - a.timestamp));
      } catch (err) {
        setError("Failed to load transactions: " + err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [doc.id]);

  const isOwner  = doc.owner?.toLowerCase() === walletAddress?.toLowerCase();
  const filtered = filter === "ALL" ? transactions : transactions.filter(t => t.action === filter);
  const counts   = transactions.reduce((acc, t) => { acc[t.action] = (acc[t.action] || 0) + 1; return acc; }, {});
  const fmtAddr  = addr => {
    if (!addr) return "—";
    return addr.toLowerCase() === walletAddress?.toLowerCase()
      ? `${addr.slice(0,6)}…${addr.slice(-4)} (You)`
      : `${addr.slice(0,6)}…${addr.slice(-4)}`;
  };

  return (
    <div style={s.overlay} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={s.panel}>

        {/* Header */}
        <div style={s.header}>
          <div>
            <div style={s.title}>Audit Log</div>
            <div style={s.subtitle}>{doc.title || "Untitled"} &nbsp;·&nbsp; #{doc.id}</div>
          </div>
          <div style={s.headerRight}>
            {!isOwner && <span style={s.viewBadge}>View Only</span>}
            <button style={s.closeBtn} onClick={onClose}>✕</button>
          </div>
        </div>

        {/* Stats strip */}
        <div style={s.statsStrip}>
          {Object.entries(ACTION_CONFIG).map(([action, cfg]) => (
            <div key={action} style={s.stat}>
              <span style={{ ...s.statNum, color: cfg.color }}>{counts[action] || 0}</span>
              <span style={s.statLabel}>{cfg.label}</span>
            </div>
          ))}
          <div style={s.statDivider} />
          <div style={s.stat}>
            <span style={{ ...s.statNum, color:"#1A2130" }}>{transactions.length}</span>
            <span style={s.statLabel}>Total</span>
          </div>
        </div>

        {/* Filter tabs */}
        <div style={s.filterRow}>
          {FILTERS.map(f => {
            const cfg = f !== "ALL" ? ACTION_CONFIG[f] : null;
            return (
              <button
                key={f}
                style={{ ...s.filterBtn, ...(filter === f ? { color: cfg?.color || "#1A2130", borderBottomColor: cfg?.color || "#1A2130" } : {}) }}
                onClick={() => setFilter(f)}
              >
                {cfg && <span>{cfg.icon} </span>}{f !== "ALL" ? cfg.label : "All"}
                {f !== "ALL" && counts[f] > 0 && (
                  <span style={{ ...s.filterCount, background: cfg.bg, color: cfg.color }}>{counts[f]}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* List */}
        <div style={s.list}>
          {loading && (
            <div style={s.center}><div style={s.spinner} /><span style={s.loadText}>Fetching blockchain history…</span></div>
          )}
          {error && <div style={s.errorBox}>{error}</div>}
          {!loading && !error && filtered.length === 0 && (
            <div style={s.center}><div style={s.emptyIcon}>📭</div><div style={s.emptyText}>No events found</div></div>
          )}
          {!loading && filtered.map((tx, i) => {
            const cfg   = ACTION_CONFIG[tx.action] || ACTION_CONFIG.ACCESSED;
            const isMe  = tx.actor?.toLowerCase() === walletAddress?.toLowerCase();
            const levelLabel = tx.grantedLevel > 0 ? ACCESS_LEVEL_LABEL[tx.grantedLevel] : null;

            return (
              <div key={tx.id} style={s.txRow}>
                <div style={s.timeline}>
                  <div style={{ ...s.dot, background: cfg.color, boxShadow: `0 0 6px ${cfg.color}55` }} />
                  {i < filtered.length - 1 && <div style={s.line} />}
                </div>
                <div style={s.txContent}>
                  <div style={s.txTop}>
                    <span style={{ ...s.actionBadge, background: cfg.bg, color: cfg.color }}>
                      {cfg.icon} {cfg.label}
                    </span>
                    {levelLabel && (
                      <span style={{ ...s.levelPill, color: cfg.color, background: cfg.bg }}>
                        {levelLabel} access
                      </span>
                    )}
                    <span style={s.txTime}>{format(new Date(tx.timestamp), "MMM d, yyyy · HH:mm:ss")}</span>
                  </div>
                  <div style={s.txDetails}>
                    <Row label="By">{<span style={{ color: isMe ? "#0D9488" : "#1A2130", fontFamily:"'JetBrains Mono',monospace", fontSize:11 }}>{fmtAddr(tx.actor)}</span>}</Row>
                    {tx.recipient && <Row label="To">{<span style={{ fontFamily:"'JetBrains Mono',monospace", fontSize:11, color:"#5A6478" }}>{fmtAddr(tx.recipient)}</span>}</Row>}
                    {tx.ipfsCID && (
                      <Row label="CID">
                        <a href={`https://gateway.pinata.cloud/ipfs/${tx.ipfsCID}`} target="_blank" rel="noreferrer" style={{ fontSize:11, color:"#0F6FEB", fontFamily:"'JetBrains Mono',monospace", textDecoration:"none" }}>
                          {tx.ipfsCID.slice(0,24)}… ↗
                        </a>
                      </Row>
                    )}
                    {tx.action === "SHARED" && tx.encryptedAESKey && (
                      <Row label="Key"><span style={{ fontSize:10, color:"#8B95A5", fontFamily:"'JetBrains Mono',monospace" }}>{tx.encryptedAESKey.slice(0,28)}… [ECDH-wrapped]</span></Row>
                    )}
                  </div>
                  <div style={s.txFooter}>
                    <span style={s.txId}>TX #{tx.id}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {!loading && transactions.length > 0 && (
          <div style={s.footer}>
            {transactions.length} transaction{transactions.length !== 1 ? "s" : ""} · Immutably recorded on Polygon
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ display:"flex",alignItems:"flex-start",gap:12,marginBottom:4 }}>
      <span style={{ fontSize:9,fontWeight:700,letterSpacing:"0.1em",textTransform:"uppercase",color:"#8B95A5",width:32,flexShrink:0,paddingTop:2 }}>{label}</span>
      <span>{children}</span>
    </div>
  );
}

const s = {
  overlay:    { position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",backdropFilter:"blur(4px)",display:"flex",justifyContent:"flex-end",zIndex:1000,fontFamily:"'Inter',sans-serif" },
  panel:      { width:500,maxWidth:"95vw",height:"100vh",background:"#fff",borderLeft:"1px solid #E2E6ED",display:"flex",flexDirection:"column",overflow:"hidden",boxShadow:"-8px 0 40px rgba(0,0,0,0.1)" },
  header:     { display:"flex",justifyContent:"space-between",alignItems:"flex-start",padding:"20px 24px",borderBottom:"1px solid #E2E6ED",flexShrink:0 },
  title:      { fontSize:15,fontWeight:700,color:"#1A2130",letterSpacing:"-0.01em" },
  subtitle:   { fontSize:11,color:"#8B95A5",marginTop:3 },
  headerRight:{ display:"flex",alignItems:"center",gap:10 },
  viewBadge:  { padding:"2px 8px",background:"#FFFBEB",border:"1px solid #FDE68A",borderRadius:4,fontSize:10,fontWeight:600,color:"#D97706" },
  closeBtn:   { background:"none",border:"none",fontSize:16,color:"#8B95A5",cursor:"pointer" },
  statsStrip: { display:"flex",alignItems:"center",padding:"12px 24px",borderBottom:"1px solid #F1F5F9",flexShrink:0,gap:0,background:"#F8F9FB",overflowX:"auto" },
  stat:       { display:"flex",flexDirection:"column",alignItems:"center",gap:2,flex:1,minWidth:52 },
  statNum:    { fontSize:18,fontWeight:700,lineHeight:1 },
  statLabel:  { fontSize:8,color:"#8B95A5",letterSpacing:"0.06em",textTransform:"uppercase",textAlign:"center" },
  statDivider:{ width:1,height:28,background:"#E2E6ED",margin:"0 8px",flexShrink:0 },
  filterRow:  { display:"flex",borderBottom:"1px solid #E2E6ED",flexShrink:0,overflowX:"auto",background:"#fff" },
  filterBtn:  { padding:"8px 10px",background:"none",border:"none",borderBottom:"2px solid transparent",color:"#8B95A5",fontSize:10,letterSpacing:"0.06em",cursor:"pointer",fontFamily:"inherit",display:"flex",alignItems:"center",gap:5,whiteSpace:"nowrap",marginBottom:-1,transition:"color 0.15s",flexShrink:0 },
  filterCount:{ padding:"1px 5px",borderRadius:8,fontSize:9 },
  list:       { flex:1,overflowY:"auto",padding:"20px 24px" },
  center:     { display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:10,padding:"48px 0",color:"#8B95A5" },
  spinner:    { width:28,height:28,border:"2px solid #E2E6ED",borderTopColor:"#7C3AED",borderRadius:"50%",animation:"spin 0.8s linear infinite" },
  loadText:   { fontSize:11,color:"#8B95A5" },
  emptyIcon:  { fontSize:28 },
  emptyText:  { fontSize:12,color:"#8B95A5" },
  errorBox:   { padding:"10px 14px",background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:6,fontSize:11,color:"#DC2626",marginBottom:16 },
  txRow:      { display:"flex",gap:14,marginBottom:0 },
  timeline:   { display:"flex",flexDirection:"column",alignItems:"center",flexShrink:0,paddingTop:3 },
  dot:        { width:8,height:8,borderRadius:"50%",flexShrink:0 },
  line:       { flex:1,width:1,background:"#E2E6ED",minHeight:20,margin:"4px 0" },
  txContent:  { flex:1,paddingBottom:20 },
  txTop:      { display:"flex",alignItems:"center",gap:8,marginBottom:8,flexWrap:"wrap" },
  actionBadge:{ padding:"2px 9px",borderRadius:4,fontSize:10,fontWeight:700,letterSpacing:"0.04em" },
  levelPill:  { padding:"2px 8px",borderRadius:4,fontSize:10,fontWeight:600 },
  txTime:     { fontSize:10,color:"#8B95A5",marginLeft:"auto" },
  txDetails:  { padding:"10px 12px",background:"#F8F9FB",border:"1px solid #F1F3F6",borderRadius:5,marginBottom:6 },
  txFooter:   { display:"flex",justifyContent:"flex-end" },
  txId:       { fontSize:9,color:"#CBD5E1",letterSpacing:"0.04em" },
  footer:     { padding:"10px 24px",borderTop:"1px solid #F1F5F9",fontSize:10,color:"#8B95A5",flexShrink:0 },
};
