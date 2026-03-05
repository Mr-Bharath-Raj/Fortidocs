// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title DocumentRegistry
 * @dev Fortidocs — records all document operations on-chain.
 *      Supports granular access levels: NONE, VIEW, EDIT.
 *      AES keys are derived deterministically from wallet signatures;
 *      wrapped keys stored on-chain for sharing.
 */
contract DocumentRegistry {

    // ─── Enums ───────────────────────────────────────────────────────────────

    enum ActionType  { CREATED, EDITED, SHARED, ACCESSED, ACCESS_REVOKED, ACCESS_UPDATED }

    /**
     * @dev Access levels:
     *   NONE (0) — no access
     *   VIEW (1) — read-only
     *   EDIT (2) — read and write
     */
    enum AccessLevel { NONE, VIEW, EDIT }

    // ─── Structs ─────────────────────────────────────────────────────────────

    struct Transaction {
        uint256     id;
        ActionType  action;
        address     actor;
        address     recipient;
        string      ipfsCID;
        string      encryptedAESKey;
        AccessLevel grantedLevel;
        uint256     timestamp;
        string      txNote;
    }

    struct Document {
        uint256 id;
        address owner;
        string  title;
        string  latestCID;
        uint256 createdAt;
        uint256 updatedAt;
        bool    exists;
    }

    struct ShareInfo {
        address     recipient;
        AccessLevel level;
        uint256     sharedAt;
        bool        active;
    }

    // ─── State ───────────────────────────────────────────────────────────────

    uint256 private _docCounter;
    uint256 private _txCounter;

    mapping(uint256 => Document)                            public  documents;
    mapping(uint256 => uint256[])                           private _docTransactions;
    mapping(uint256 => Transaction)                         public  transactions;
    mapping(address => uint256[])                           private _ownedDocuments;
    mapping(address => uint256[])                           private _sharedWithMe;
    mapping(uint256 => mapping(address => AccessLevel))     public  accessLevel;
    mapping(uint256 => ShareInfo[])                         private _shareHistory;

    // ─── Events ──────────────────────────────────────────────────────────────

    event DocumentCreated  (uint256 indexed docId, address indexed owner,     string ipfsCID, uint256 timestamp);
    event DocumentEdited   (uint256 indexed docId, address indexed editor,    string newCID,  uint256 timestamp);
    event DocumentShared   (uint256 indexed docId, address indexed sender,    address indexed recipient, AccessLevel level, uint256 timestamp);
    event DocumentAccessed (uint256 indexed docId, address indexed accessor,  uint256 timestamp);
    event AccessUpdated    (uint256 indexed docId, address indexed recipient, AccessLevel oldLevel, AccessLevel newLevel, uint256 timestamp);
    event AccessRevoked    (uint256 indexed docId, address indexed recipient, uint256 timestamp);

    // ─── Modifiers ───────────────────────────────────────────────────────────

    modifier docExists(uint256 docId) {
        require(documents[docId].exists, "Document does not exist");
        _;
    }

    modifier onlyOwner(uint256 docId) {
        require(documents[docId].exists, "Document does not exist");
        require(documents[docId].owner == msg.sender, "Not the document owner");
        _;
    }

    modifier onlyAuthorized(uint256 docId) {
        require(documents[docId].exists, "Document does not exist");
        require(
            documents[docId].owner == msg.sender ||
            accessLevel[docId][msg.sender] >= AccessLevel.VIEW,
            "No access to this document"
        );
        _;
    }

    modifier onlyEditor(uint256 docId) {
        require(documents[docId].exists, "Document does not exist");
        require(
            documents[docId].owner == msg.sender ||
            accessLevel[docId][msg.sender] == AccessLevel.EDIT,
            "Edit access required"
        );
        _;
    }

    // ─── Write Functions ─────────────────────────────────────────────────────

    function createDocument(string memory title, string memory ipfsCID)
        external returns (uint256)
    {
        _docCounter++;
        uint256 docId = _docCounter;

        documents[docId] = Document({
            id: docId, owner: msg.sender, title: title,
            latestCID: ipfsCID, createdAt: block.timestamp,
            updatedAt: block.timestamp, exists: true
        });

        accessLevel[docId][msg.sender] = AccessLevel.EDIT;
        _ownedDocuments[msg.sender].push(docId);
        _record(docId, ActionType.CREATED, msg.sender, address(0), ipfsCID, "", AccessLevel.NONE, "Document created");

        emit DocumentCreated(docId, msg.sender, ipfsCID, block.timestamp);
        return docId;
    }

    function editDocument(uint256 docId, string memory newCID, string memory title)
        external onlyEditor(docId)
    {
        Document storage doc = documents[docId];
        doc.latestCID = newCID;
        doc.updatedAt = block.timestamp;
        if (bytes(title).length > 0) doc.title = title;

        _record(docId, ActionType.EDITED, msg.sender, address(0), newCID, "", AccessLevel.NONE, "Document edited");
        emit DocumentEdited(docId, msg.sender, newCID, block.timestamp);
    }

    /**
     * @notice Share document with a wallet at a chosen access level.
     * @param docId            Target document.
     * @param recipient        Recipient wallet.
     * @param encryptedAESKey  AES key wrapped via ECDH shared secret (stored on-chain).
     * @param level            VIEW (1) or EDIT (2).
     */
    function shareDocument(
        uint256 docId,
        address recipient,
        string memory encryptedAESKey,
        AccessLevel level
    ) external onlyOwner(docId) {
        require(recipient != address(0) && recipient != msg.sender, "Invalid recipient");
        require(level == AccessLevel.VIEW || level == AccessLevel.EDIT, "Invalid access level");

        bool isNew = accessLevel[docId][recipient] == AccessLevel.NONE;
        accessLevel[docId][recipient] = level;

        if (isNew) {
            _sharedWithMe[recipient].push(docId);
            _shareHistory[docId].push(ShareInfo({ recipient: recipient, level: level, sharedAt: block.timestamp, active: true }));
        } else {
            for (uint256 i = 0; i < _shareHistory[docId].length; i++) {
                if (_shareHistory[docId][i].recipient == recipient) {
                    _shareHistory[docId][i].level  = level;
                    _shareHistory[docId][i].active = true;
                    break;
                }
            }
        }

        string memory note = level == AccessLevel.EDIT ? "Shared with EDIT access" : "Shared with VIEW access";
        _record(docId, ActionType.SHARED, msg.sender, recipient, documents[docId].latestCID, encryptedAESKey, level, note);
        emit DocumentShared(docId, msg.sender, recipient, level, block.timestamp);
    }

    /**
     * @notice Promote or demote an existing recipient's access level (no key re-transfer needed).
     */
    function updateAccess(uint256 docId, address recipient, AccessLevel newLevel)
        external onlyOwner(docId)
    {
        require(accessLevel[docId][recipient] != AccessLevel.NONE, "Recipient has no access");
        require(newLevel == AccessLevel.VIEW || newLevel == AccessLevel.EDIT, "Invalid level");

        AccessLevel oldLevel = accessLevel[docId][recipient];
        accessLevel[docId][recipient] = newLevel;

        for (uint256 i = 0; i < _shareHistory[docId].length; i++) {
            if (_shareHistory[docId][i].recipient == recipient) {
                _shareHistory[docId][i].level = newLevel;
                break;
            }
        }

        string memory note = newLevel == AccessLevel.EDIT ? "Access upgraded to EDIT" : "Access downgraded to VIEW";
        _record(docId, ActionType.ACCESS_UPDATED, msg.sender, recipient, "", "", newLevel, note);
        emit AccessUpdated(docId, recipient, oldLevel, newLevel, block.timestamp);
    }

    /**
     * @notice Revoke all access for a recipient.
     */
    function revokeAccess(uint256 docId, address recipient) external onlyOwner(docId) {
        require(accessLevel[docId][recipient] != AccessLevel.NONE, "No active access to revoke");

        accessLevel[docId][recipient] = AccessLevel.NONE;

        for (uint256 i = 0; i < _shareHistory[docId].length; i++) {
            if (_shareHistory[docId][i].recipient == recipient) {
                _shareHistory[docId][i].active = false;
                break;
            }
        }

        _record(docId, ActionType.ACCESS_REVOKED, msg.sender, recipient, "", "", AccessLevel.NONE, "Access revoked");
        emit AccessRevoked(docId, recipient, block.timestamp);
    }

    function recordAccess(uint256 docId) external onlyAuthorized(docId) {
        _record(docId, ActionType.ACCESSED, msg.sender, address(0), documents[docId].latestCID, "", AccessLevel.NONE, "Document accessed");
        emit DocumentAccessed(docId, msg.sender, block.timestamp);
    }

    // ─── Internal ────────────────────────────────────────────────────────────

    function _record(
        uint256 docId, ActionType action, address actor, address recipient,
        string memory cid, string memory key, AccessLevel level, string memory note
    ) internal {
        _txCounter++;
        transactions[_txCounter] = Transaction({
            id: _txCounter, action: action, actor: actor, recipient: recipient,
            ipfsCID: cid, encryptedAESKey: key, grantedLevel: level,
            timestamp: block.timestamp, txNote: note
        });
        _docTransactions[docId].push(_txCounter);
    }

    // ─── View Functions ──────────────────────────────────────────────────────

    function getDocument(uint256 docId) external view docExists(docId) returns (Document memory) {
        return documents[docId];
    }

    function getDocumentTransactions(uint256 docId) external view onlyAuthorized(docId) returns (Transaction[] memory) {
        uint256[] memory ids = _docTransactions[docId];
        Transaction[] memory list = new Transaction[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) list[i] = transactions[ids[i]];
        return list;
    }

    function getMyDocuments() external view returns (Document[] memory) {
        uint256[] memory ids = _ownedDocuments[msg.sender];
        Document[] memory docs = new Document[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) docs[i] = documents[ids[i]];
        return docs;
    }

    function getSharedWithMe() external view returns (Document[] memory) {
        uint256[] memory ids = _sharedWithMe[msg.sender];
        Document[] memory docs = new Document[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) docs[i] = documents[ids[i]];
        return docs;
    }

    function getMyAccessLevel(uint256 docId) external view docExists(docId) returns (AccessLevel) {
        if (documents[docId].owner == msg.sender) return AccessLevel.EDIT;
        return accessLevel[docId][msg.sender];
    }

    function getShareHistory(uint256 docId) external view onlyOwner(docId) returns (ShareInfo[] memory) {
        return _shareHistory[docId];
    }

    function getDocumentCount()   external view returns (uint256) { return _docCounter; }
    function getTransactionCount() external view returns (uint256) { return _txCounter; }
}
