import React from "react";
import { useWallet } from "./utils/useWallet";

export default function App() {
  const { address, isConnected, isConnecting, error, connect, disconnect, formatAddress, isCorrectNetwork, switchNetwork } = useWallet();

  return (
    <div style={{ fontFamily: "Inter, sans-serif", padding: 40, maxWidth: 600, margin: "0 auto" }}>
      <h1 style={{ fontSize: 28, fontWeight: 700 }}>📄 Fortidocs</h1>
      <p style={{ color: "#5A6478" }}>Decentralized encrypted document management</p>

      {!isConnected ? (
        <button
          onClick={connect}
          disabled={isConnecting}
          style={{ marginTop: 24, padding: "12px 24px", background: "#7C3AED", color: "#fff", border: "none", borderRadius: 8, fontSize: 15, cursor: "pointer" }}
        >
          {isConnecting ? "Connecting…" : "Connect MetaMask"}
        </button>
      ) : (
        <div style={{ marginTop: 24 }}>
          <div style={{ padding: "12px 16px", background: "#F3EFFF", borderRadius: 8, marginBottom: 12 }}>
            ✅ Connected: <strong>{formatAddress(address)}</strong>
          </div>

          {!isCorrectNetwork && (
            <div style={{ padding: "12px 16px", background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 8, marginBottom: 12 }}>
              ⚠️ Wrong network.{" "}
              <button onClick={switchNetwork} style={{ background: "none", border: "none", color: "#D97706", fontWeight: 700, cursor: "pointer" }}>
                Switch to Mumbai
              </button>
            </div>
          )}

          <button
            onClick={disconnect}
            style={{ padding: "8px 18px", background: "#F1F5F9", border: "1px solid #E2E6ED", borderRadius: 6, cursor: "pointer" }}
          >
            Disconnect
          </button>
        </div>
      )}

      {error && (
        <div style={{ marginTop: 16, padding: "10px 14px", background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 6, color: "#DC2626", fontSize: 13 }}>
          {error}
        </div>
      )}
    </div>
  );
}