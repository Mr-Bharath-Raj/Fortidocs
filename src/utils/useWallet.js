/**
 * useWallet.js  —  Fortidocs
 * MetaMask connection, ECDH session key pair generation,
 * and network management.
 */

import { useState, useEffect, useCallback } from "react";
import { ethers } from "ethers";
import { generateECDHKeyPair, storeECDHKeyPair, clearKeys } from "../utils/encryption";

export function useWallet() {
  const [address,          setAddress]          = useState(null);
  const [chainId,          setChainId]          = useState(null);
  const [isConnecting,     setIsConnecting]     = useState(false);
  const [error,            setError]            = useState(null);
  const [isCorrectNetwork, setIsCorrectNetwork] = useState(false);

  const TARGET_CHAIN_ID = parseInt(import.meta.env.VITE_CHAIN_ID || "80001");

  const checkNetwork = useCallback(async (provider) => {
    const network = await provider.getNetwork();
    const id      = Number(network.chainId);
    setChainId(id);
    setIsCorrectNetwork(id === TARGET_CHAIN_ID);
    return id;
  }, [TARGET_CHAIN_ID]);

  // Generate ECDH key pair and store for this session
  const initSession = useCallback(async (addr) => {
    const keyPair = await generateECDHKeyPair();
    storeECDHKeyPair(addr, keyPair);
  }, []);

  // Check if already connected on mount
  useEffect(() => {
    const check = async () => {
      if (!window.ethereum) return;
      try {
        const provider = new ethers.BrowserProvider(window.ethereum);
        const accounts = await provider.listAccounts();
        if (accounts.length > 0) {
          const addr = accounts[0].address;
          setAddress(addr);
          await checkNetwork(provider);
          await initSession(addr);
        }
      } catch (err) {
        console.error("Wallet check failed:", err);
      }
    };
    check();
  }, [checkNetwork, initSession]);

  // Listen for MetaMask events
  useEffect(() => {
    if (!window.ethereum) return;

    const onAccountsChanged = async (accounts) => {
      if (accounts.length === 0) {
        setAddress(null);
        clearKeys();
      } else {
        setAddress(accounts[0]);
        await initSession(accounts[0]);
      }
    };

    const onChainChanged = (chainIdHex) => {
      const id = parseInt(chainIdHex, 16);
      setChainId(id);
      setIsCorrectNetwork(id === TARGET_CHAIN_ID);
    };

    window.ethereum.on("accountsChanged", onAccountsChanged);
    window.ethereum.on("chainChanged",    onChainChanged);
    return () => {
      window.ethereum.removeListener("accountsChanged", onAccountsChanged);
      window.ethereum.removeListener("chainChanged",    onChainChanged);
    };
  }, [TARGET_CHAIN_ID, initSession]);

  const connect = useCallback(async () => {
    if (!window.ethereum) {
      setError("MetaMask not detected. Please install the MetaMask extension.");
      return;
    }
    setIsConnecting(true);
    setError(null);
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send("eth_requestAccounts", []);
      const signer = await provider.getSigner();
      const addr   = await signer.getAddress();
      setAddress(addr);
      await checkNetwork(provider);
      await initSession(addr);
    } catch (err) {
      setError(err.message || "Failed to connect wallet.");
    } finally {
      setIsConnecting(false);
    }
  }, [checkNetwork, initSession]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setChainId(null);
    clearKeys();
  }, []);

  const switchNetwork = useCallback(async () => {
    if (!window.ethereum) return;
    const chainHex = `0x${TARGET_CHAIN_ID.toString(16)}`;
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
    } catch (err) {
      if (err.code === 4902) {
        try {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [{
              chainId: chainHex,
              chainName: "Polygon Mumbai",
              nativeCurrency: { name: "MATIC", symbol: "MATIC", decimals: 18 },
              rpcUrls: ["https://rpc-mumbai.maticvigil.com"],
              blockExplorerUrls: ["https://mumbai.polygonscan.com"],
            }],
          });
        } catch (addErr) { setError("Failed to add network: " + addErr.message); }
      } else {
        setError("Failed to switch network: " + err.message);
      }
    }
  }, [TARGET_CHAIN_ID]);

  return {
    address,
    chainId,
    isConnected: !!address,
    isConnecting,
    isCorrectNetwork,
    error,
    connect,
    disconnect,
    switchNetwork,
    formatAddress: (addr) => addr ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : "",
  };
}
