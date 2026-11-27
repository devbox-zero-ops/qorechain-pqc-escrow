// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IQorePQCKeyStatus {
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey);
}

interface IQorePQCVerify {
    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool valid);
}

contract QoreEscrowPQC {
    IQorePQCKeyStatus public constant PQC_KEY_STATUS =
        IQorePQCKeyStatus(0x0000000000000000000000000000000000000a02);
    IQorePQCVerify public constant PQC_VERIFY =
        IQorePQCVerify(0x0000000000000000000000000000000000000a01);

    struct Escrow {
        address owner;
        address beneficiary;
        uint256 amount;
        uint64 unlockTime;
        uint64 nonce;
        bytes32 milestoneHash;
        bool closed;
        uint8 algorithmId;
    }

    uint256 public nextEscrowId;
    mapping(uint256 => Escrow) public escrows;

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed owner,
        address indexed beneficiary,
        uint256 amount,
        uint64 unlockTime,
        bytes32 milestoneHash
    );

    event EscrowReleased(
        uint256 indexed escrowId,
        address indexed owner,
        address indexed beneficiary,
        uint256 amount,
        uint64 nonce
    );

    event EscrowCancelled(
        uint256 indexed escrowId,
        address indexed owner,
        uint256 amount,
        uint64 nonce
    );

    error InvalidAmount();
    error InvalidBeneficiary();
    error PQCKeyNotRegistered();
    error EscrowNotFound();
    error EscrowAlreadyClosed();
    error EscrowLocked(uint64 unlockTime, uint256 currentTime);
    error InvalidPQCSignature();
    error TransferFailed();

    function createEscrow(
        address beneficiary,
        uint64 unlockTime,
        bytes32 milestoneHash
    ) external payable returns (uint256 escrowId) {
        if (msg.value == 0) revert InvalidAmount();
        if (beneficiary == address(0)) revert InvalidBeneficiary();

        (bool registered, uint8 algorithmId, bytes memory pubkey) =
            PQC_KEY_STATUS.pqcKeyStatus(msg.sender);
        if (!registered || pubkey.length == 0) revert PQCKeyNotRegistered();

        escrowId = ++nextEscrowId;
        escrows[escrowId] = Escrow({
            owner: msg.sender,
            beneficiary: beneficiary,
            amount: msg.value,
            unlockTime: unlockTime,
            nonce: 0,
            milestoneHash: milestoneHash,
            closed: false,
            algorithmId: algorithmId
        });

        emit EscrowCreated(
            escrowId,
            msg.sender,
            beneficiary,
            msg.value,
            unlockTime,
            milestoneHash
        );
    }

    function buildActionMessage(uint256 escrowId, string memory action)
        public
        view
        returns (bytes memory)
    {
        Escrow storage e = escrows[escrowId];
        if (e.owner == address(0)) revert EscrowNotFound();

        return abi.encodePacked(
            "QORE_ESCROW_PQC_V1|",
            block.chainid,
            address(this),
            escrowId,
            action,
            e.nonce,
            e.beneficiary,
            e.amount
        );
    }

    function releaseWithPQC(uint256 escrowId, bytes calldata mlDsaSignature) external {
        Escrow storage e = escrows[escrowId];
        if (e.owner == address(0)) revert EscrowNotFound();
        if (e.closed) revert EscrowAlreadyClosed();
        if (block.timestamp < e.unlockTime) {
            revert EscrowLocked(e.unlockTime, block.timestamp);
        }

        (bool registered, , bytes memory pubkey) = PQC_KEY_STATUS.pqcKeyStatus(e.owner);
        if (!registered || pubkey.length == 0) revert PQCKeyNotRegistered();

        bytes memory message = buildActionMessage(escrowId, "RELEASE");
        bool valid = PQC_VERIFY.pqcVerify(pubkey, mlDsaSignature, message);
        if (!valid) revert InvalidPQCSignature();

        e.nonce += 1;
        e.closed = true;

        uint256 payout = e.amount;
        address recipient = e.beneficiary;
        (bool ok, ) = payable(recipient).call{value: payout}("");
        if (!ok) revert TransferFailed();

        emit EscrowReleased(escrowId, e.owner, recipient, payout, e.nonce);
    }

    function cancelWithPQC(uint256 escrowId, bytes calldata mlDsaSignature) external {
        Escrow storage e = escrows[escrowId];
        if (e.owner == address(0)) revert EscrowNotFound();
        if (e.closed) revert EscrowAlreadyClosed();

        (bool registered, , bytes memory pubkey) = PQC_KEY_STATUS.pqcKeyStatus(e.owner);
        if (!registered || pubkey.length == 0) revert PQCKeyNotRegistered();

        bytes memory message = buildActionMessage(escrowId, "CANCEL");
        bool valid = PQC_VERIFY.pqcVerify(pubkey, mlDsaSignature, message);
        if (!valid) revert InvalidPQCSignature();

        e.nonce += 1;
        e.closed = true;

        uint256 refund = e.amount;
        address owner = e.owner;
        (bool ok, ) = payable(owner).call{value: refund}("");
        if (!ok) revert TransferFailed();

        emit EscrowCancelled(escrowId, owner, refund, e.nonce);
    }

    function getEscrow(uint256 escrowId) external view returns (Escrow memory) {
        if (escrows[escrowId].owner == address(0)) revert EscrowNotFound();
        return escrows[escrowId];
    }
}
