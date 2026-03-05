import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { useState, useCallback, useEffect, useRef } from "react";
import {
  getOrDeriveDocumentKey,
  encryptDocument,
  decryptDocument,
  encodeEncryptedBundle,
  decodeEncryptedBundle,
  storeDocumentKey,
} from "../utils/encryption";
import { uploadToPinata, fetchFromIPFS } from "../utils/pinata";
import {
  createDocumentOnChain,
  editDocumentOnChain,
  recordAccessOnChain,
  getMyAccessLevel,
  ACCESS_LEVEL,
  ACCESS_LEVEL_LABEL,
} from "../utils/contract";
import ShareModal from "./ShareModal";
import AuditLog from "./AuditLog";
import toast from "react-hot-toast";

const AUTO_SAVE_DELAY = 30000;

export default function Editor({ doc, walletAddress, onBack }) {
  const [title,       setTitle]       = useState(doc?.title || "");
  const [isSaving,    setIsSaving]    = useState(false);
  const [isLoading,   setIsLoading]   = useState(true);
  const [loadStatus,  setLoadStatus]  = useState("Requesting document key from wallet…");
  const [lastSaved,   setLastSaved]   = useState(null);
  const [docId,       setDocId]       = useState(doc?.id || null);
  const [showShare,   setShowShare]   = useState(false);
  const [showAudit,   setShowAudit]   = useState(false);
  const [isNew,       setIsNew]       = useState(!doc?.id);
  const [latestDoc,   setLatestDoc]   = useState(doc);
  const [accessLevel, setAccessLevel] = useState(null); // null = loading
  const autoSaveRef = useRef(null);

  // Determine if user can edit (owner always can; shared depends on level)
  const canEdit = accessLevel === ACCESS_LEVEL.EDIT;
  const isOwner = doc?.owner
    ? doc.owner.toLowerCase() === walletAddress?.toLowerCase()
    : true;

  const editor = useEditor({
    extensions: [
      StarterKit, Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false }),
      Image, Table.configure({ resizable: true }),
      TableRow, TableHeader, TableCell,
    ],
    content: "<p></p>",
    editable: false, // set to true after key is derived
    onUpdate: () => {
      if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
      if (!isNew) {
        autoSaveRef.current = setTimeout(() => handleSave(true), AUTO_SAVE_DELAY);
      }
    },
  });

  // ── Load document / derive key on mount ────────────────────────────────────
  useEffect(() => {
    const load = async () => {
      if (!editor) return;
      setIsLoading(true);

      try {
        // Step 1: Determine access level
        if (isNew) {
          setAccessLevel(ACCESS_LEVEL.EDIT);
        } else {
          setLoadStatus("Checking access level…");
          const level = await getMyAccessLevel(doc.id);
          setAccessLevel(level);

          if (level === ACCESS_LEVEL.NONE) {
            toast.error("You do not have access to this document.");
            setIsLoading(false);
            return;
          }

          // Step 2: Derive (or re-derive) the AES key from wallet signature
          setLoadStatus("Requesting document key from wallet… (sign the MetaMask prompt)");
          const aesKey = await getOrDeriveDocumentKey(walletAddress, doc.id);

          // Step 3: Record the access event on-chain
          setLoadStatus("Recording access on blockchain…");
          await recordAccessOnChain(doc.id);

          // Step 4: Fetch and decrypt
          setLoadStatus("Fetching encrypted document from IPFS…");
          const encBundle = await fetchFromIPFS(doc.latestCID);

          setLoadStatus("Decrypting…");
          const { ciphertext, iv } = decodeEncryptedBundle(encBundle);
          const plaintext          = await decryptDocument(ciphertext, iv, aesKey);
          const parsed             = JSON.parse(plaintext);

          editor.commands.setContent(parsed.content || "<p></p>");
          setTitle(parsed.title || doc.title || "");
        }

        editor.setEditable(level === ACCESS_LEVEL.EDIT || isNew);

      } catch (err) {
        toast.error("Failed to open document: " + err.message);
        console.error(err);
      } finally {
        setIsLoading(false);
      }
    };

    if (editor) load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // ── Save ───────────────────────────────────────────────────────────────────
  const handleSave = useCallback(async (isAutoSave = false) => {
    if (!editor || isSaving || !canEdit) return;
    setIsSaving(true);
    const tid = isAutoSave ? null : toast.loading("Saving…");

    try {
      // Derive (or get cached) AES key
      const tempId = docId || "new";
      const aesKey = await getOrDeriveDocumentKey(walletAddress, tempId);

      // Encrypt
      const json    = JSON.stringify({ title, content: editor.getJSON(), savedAt: new Date().toISOString(), version: "1.0" });
      const { ciphertext, iv } = await encryptDocument(json, aesKey);
      const bundle  = encodeEncryptedBundle(ciphertext, iv);

      // Upload to IPFS
      const cid = await uploadToPinata(bundle, title, walletAddress);

      // Record on-chain
      let newDocId = docId;
      if (isNew || !docId) {
        const { docId: id, txHash } = await createDocumentOnChain(title || "Untitled", cid);
        newDocId = id;

        // Now we have the real docId — re-derive key under the correct id and cache it
        const realKey = await getOrDeriveDocumentKey(walletAddress, id);
        storeDocumentKey(id, realKey);

        setDocId(id);
        setIsNew(false);
        if (!isAutoSave) toast.success(`Document created! TX: ${txHash?.slice(0, 10)}…`, { id: tid });
      } else {
        const { txHash } = await editDocumentOnChain(docId, cid, title);
        if (!isAutoSave) toast.success(`Saved! TX: ${txHash?.slice(0, 10)}…`, { id: tid });
      }

      setLastSaved(new Date());
      setLatestDoc(prev => ({ ...prev, id: newDocId, latestCID: cid, title }));
    } catch (err) {
      toast.error("Save failed: " + err.message, { id: tid });
    } finally {
      setIsSaving(false);
    }
  }, [editor, title, walletAddress, docId, isNew, isSaving, canEdit]);

  // ── Toolbar helpers ────────────────────────────────────────────────────────
  const Btn = ({ onClick, active, title, disabled, children }) => (
    <button
      title={title}
      onClick={onClick}
      disabled={disabled}
      style={{ ...tb.btn, ...(active ? tb.active : {}), ...(disabled ? tb.disabled : {}) }}
      onMouseEnter={e => { if (!active && !disabled) e.currentTarget.style.background = "rgba(255,255,255,0.1)"; }}
      onMouseLeave={e => { if (!active && !disabled) e.currentTarget.style.background = "transparent"; }}
    >{children}</button>
  );
  const Sep = () => <div style={tb.sep} />;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div style={styles.root}>

      {/* Top bar */}
      <div style={styles.topBar}>
        <div style={styles.topLeft}>
          <button style={styles.backBtn} onClick={onBack}>← Back</button>
          <input
            style={styles.titleInput}
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Untitled Document"
            disabled={!canEdit}
          />
          {docId && <span style={styles.docIdChip}>#{docId}</span>}
        </div>

        <div style={styles.topRight}>
          {lastSaved && <span style={styles.savedText}>Saved {lastSaved.toLocaleTimeString()}</span>}

          {/* Access level badge */}
          {accessLevel !== null && !isNew && (
            <AccessBadge level={accessLevel} isOwner={isOwner} />
          )}

          <button style={styles.auditBtn} onClick={() => setShowAudit(true)}>📋 Audit Log</button>

          {isOwner && !isNew && (
            <button style={styles.shareBtn} onClick={() => setShowShare(true)}>⇉ Share</button>
          )}

          {canEdit && (
            <button
              style={{ ...styles.saveBtn, opacity: isSaving ? 0.6 : 1 }}
              onClick={() => handleSave(false)}
              disabled={isSaving}
            >
              {isSaving ? "Saving…" : isNew ? "Create on Chain" : "Save"}
            </button>
          )}
        </div>
      </div>

      {/* Toolbar — only shown when user can edit */}
      {canEdit && editor && !isLoading && (
        <div style={tb.bar}>
          <Btn onClick={() => editor.chain().focus().toggleBold().run()}         active={editor.isActive("bold")}              title="Bold"><b>B</b></Btn>
          <Btn onClick={() => editor.chain().focus().toggleItalic().run()}       active={editor.isActive("italic")}            title="Italic"><i>I</i></Btn>
          <Btn onClick={() => editor.chain().focus().toggleUnderline().run()}    active={editor.isActive("underline")}         title="Underline"><u>U</u></Btn>
          <Btn onClick={() => editor.chain().focus().toggleStrike().run()}       active={editor.isActive("strike")}            title="Strike"><s>S</s></Btn>
          <Sep />
          {[1,2,3].map(l => <Btn key={l} onClick={() => editor.chain().focus().toggleHeading({level:l}).run()} active={editor.isActive("heading",{level:l})} title={`H${l}`}>H{l}</Btn>)}
          <Sep />
          {["left","center","right"].map(a => <Btn key={a} onClick={() => editor.chain().focus().setTextAlign(a).run()} active={editor.isActive({textAlign:a})} title={`Align ${a}`}>{a[0].toUpperCase()}</Btn>)}
          <Sep />
          <Btn onClick={() => editor.chain().focus().toggleBulletList().run()}   active={editor.isActive("bulletList")}        title="Bullet list">• List</Btn>
          <Btn onClick={() => editor.chain().focus().toggleOrderedList().run()}  active={editor.isActive("orderedList")}       title="Ordered list">1. List</Btn>
          <Sep />
          <Btn onClick={() => editor.chain().focus().toggleCodeBlock().run()}    active={editor.isActive("codeBlock")}         title="Code block">{"</>"}</Btn>
          <Btn onClick={() => editor.chain().focus().toggleBlockquote().run()}   active={editor.isActive("blockquote")}        title="Quote">❝</Btn>
          <Btn onClick={() => editor.chain().focus().toggleHighlight().run()}    active={editor.isActive("highlight")}         title="Highlight">Hl</Btn>
          <Sep />
          <Btn onClick={() => editor.chain().focus().insertTable({ rows:3, cols:3, withHeaderRow:true }).run()} title="Insert table">⊞ Table</Btn>
          <Sep />
          <Btn onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()} title="Undo">↩</Btn>
          <Btn onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()} title="Redo">↪</Btn>
        </div>
      )}

      {/* Editor area */}
      <div style={styles.editorArea}>
        {isLoading ? (
          <div style={styles.loadScreen}>
            <div style={styles.loadSpinner} />
            <div style={styles.loadTitle}>Opening document</div>
            <div style={styles.loadStatus}>{loadStatus}</div>
          </div>
        ) : (
          <div style={styles.page}>
            <EditorContent editor={editor} />
          </div>
        )}
      </div>

      {/* Status bar */}
      <div style={styles.statusBar}>
        <span style={styles.statusItem}>🔐 AES-256-GCM · Deterministic key derivation</span>
        {docId && <span style={styles.statusItem}>⛓️ Doc #{docId} on Polygon</span>}
        {!canEdit && !isLoading && <span style={{ ...styles.statusItem, color:"#D97706" }}>👁️ View-only — edits are disabled</span>}
      </div>

      {showShare && latestDoc && (
        <ShareModal doc={latestDoc} walletAddress={walletAddress} onClose={() => setShowShare(false)} onShared={() => setShowShare(false)} />
      )}
      {showAudit && latestDoc?.id && (
        <AuditLog doc={latestDoc} walletAddress={walletAddress} onClose={() => setShowAudit(false)} />
      )}
    </div>
  );
}

function AccessBadge({ level, isOwner }) {
  const map = {
    [ACCESS_LEVEL.EDIT]: { label: isOwner ? "Owner" : "Can Edit", color: "#7C3AED", bg: "#F3EFFF", icon: isOwner ? "👑" : "✏️" },
    [ACCESS_LEVEL.VIEW]: { label: "View Only", color: "#0D9488", bg: "#EDFAF8", icon: "👁️" },
  };
  const cfg = map[level];
  if (!cfg) return null;
  return (
    <div style={{ padding:"4px 10px",background:cfg.bg,borderRadius:5,fontSize:11,fontWeight:600,color:cfg.color,fontFamily:"'Inter',sans-serif",display:"flex",alignItems:"center",gap:5 }}>
      {cfg.icon} {cfg.label}
    </div>
  );
}

const styles = {
  root:        { display:"flex",flexDirection:"column",height:"100vh",background:"#F5F4EF",overflow:"hidden",fontFamily:"'Inter',sans-serif" },
  topBar:      { display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 20px",background:"#1A1A2E",borderBottom:"1px solid rgba(0,255,178,0.1)",flexShrink:0,gap:12 },
  topLeft:     { display:"flex",alignItems:"center",gap:12,flex:1,minWidth:0 },
  backBtn:     { padding:"6px 12px",background:"transparent",border:"1px solid rgba(255,255,255,0.15)",color:"rgba(255,255,255,0.5)",fontSize:11,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace",borderRadius:3,flexShrink:0 },
  titleInput:  { background:"transparent",border:"none",borderBottom:"1px solid transparent",color:"#fff",fontSize:15,fontFamily:"'Georgia',serif",fontWeight:600,outline:"none",flex:1,minWidth:0,padding:"2px 0" },
  docIdChip:   { padding:"2px 8px",background:"rgba(0,255,178,0.08)",border:"1px solid rgba(0,255,178,0.15)",borderRadius:3,fontSize:10,color:"rgba(0,255,178,0.6)",fontFamily:"'JetBrains Mono',monospace",flexShrink:0 },
  topRight:    { display:"flex",alignItems:"center",gap:8,flexShrink:0 },
  savedText:   { fontSize:10,color:"rgba(255,255,255,0.25)",fontFamily:"'JetBrains Mono',monospace" },
  auditBtn:    { padding:"6px 12px",background:"transparent",border:"1px solid rgba(255,255,255,0.12)",color:"rgba(255,255,255,0.5)",fontSize:11,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace",borderRadius:3 },
  shareBtn:    { padding:"6px 14px",background:"transparent",border:"1px solid rgba(123,94,167,0.5)",color:"#B39DDB",fontSize:11,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace",borderRadius:3 },
  saveBtn:     { padding:"6px 16px",background:"transparent",border:"1px solid #00FFB2",color:"#00FFB2",fontSize:11,cursor:"pointer",fontFamily:"'JetBrains Mono',monospace",borderRadius:3,transition:"all 0.2s" },
  editorArea:  { flex:1,overflow:"auto",background:"#F5F4EF",display:"flex",justifyContent:"center",padding:"40px 20px" },
  page:        { width:816,minHeight:1056,background:"#fff",boxShadow:"0 2px 40px rgba(0,0,0,0.12)",padding:"72px 96px",borderRadius:1 },
  loadScreen:  { display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:14,flex:1,color:"#333",fontFamily:"'Inter',sans-serif" },
  loadSpinner: { width:36,height:36,border:"3px solid rgba(0,0,0,0.08)",borderTopColor:"#7C3AED",borderRadius:"50%",animation:"spin 0.8s linear infinite" },
  loadTitle:   { fontSize:15,fontWeight:600,color:"#1A2130" },
  loadStatus:  { fontSize:12,color:"#8B95A5",maxWidth:360,textAlign:"center",lineHeight:1.5 },
  statusBar:   { display:"flex",alignItems:"center",gap:20,padding:"5px 20px",background:"#1A1A2E",borderTop:"1px solid rgba(0,255,178,0.06)",flexShrink:0 },
  statusItem:  { fontSize:10,color:"rgba(255,255,255,0.3)",fontFamily:"'JetBrains Mono',monospace",letterSpacing:"0.04em" },
};

const tb = {
  bar:     { display:"flex",alignItems:"center",gap:2,padding:"5px 16px",background:"#16213E",borderBottom:"1px solid rgba(255,255,255,0.06)",flexShrink:0,overflowX:"auto",flexWrap:"wrap" },
  btn:     { padding:"5px 9px",background:"transparent",border:"none",color:"rgba(255,255,255,0.6)",cursor:"pointer",fontSize:12,borderRadius:3,fontFamily:"'Georgia',serif",transition:"background 0.1s",minWidth:28 },
  active:  { background:"rgba(124,58,237,0.2)",color:"#C4B5FD" },
  disabled:{ opacity:0.3,cursor:"not-allowed" },
  sep:     { width:1,height:20,background:"rgba(255,255,255,0.1)",margin:"0 4px",flexShrink:0 },
};
