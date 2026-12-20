// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {AnchorRegistry} from "../src/AnchorRegistry.sol";
import {DiplomaSBT} from "../src/DiplomaSBT.sol";
import {DocumentRegistry} from "../src/DocumentRegistry.sol";
import {EducationFund} from "../src/EducationFund.sol";
import {EthereumDIDRegistry} from "../src/EthereumDIDRegistry.sol";
import {FeeSchedule} from "../src/FeeSchedule.sol";
import {GovernanceCouncil} from "../src/GovernanceCouncil.sol";
import {ObjectionRegistry} from "../src/ObjectionRegistry.sol";
import {PaymentLedger} from "../src/PaymentLedger.sol";
import {StudentCardRegistry} from "../src/StudentCardRegistry.sol";

/// Consortium deployment + bootstrap. The deployer registers programs and grants roles, then hands
/// DEFAULT_ADMIN_ROLE of every contract to the GovernanceCouncil and renounces its own, so every later change goes
/// through a public, timelocked council proposal. `deploy()` holds all the logic and is what test/Deployment.t.sol calls.
/// Default council: one government superadmin (Kemdikti) with requiredGov = 1 and requiredCampus = 0, who is also the
/// guardian; a multi-party council is the same script with COUNCIL_CAMPUS and higher thresholds.
/// COUNCIL_MIN_DELAY is the council's fixed timelock floor (default 7 days, the production value): no later
/// `setDelay` proposal can go below it. Only the local demo lowers it (infra/local sets it to its 120 s timelock).
/// The deploy reverts when COUNCIL_DELAY is below COUNCIL_MIN_DELAY.
/// DocumentRegistry, FeeSchedule and ObjectionRegistry have no admin at all: their rights come from
/// AcademicAnchor (campus keys, AUTHORITY, pause), so the council governs them through the anchor.
/// StudentCardRegistry takes its writers from the anchor too; its own admin (the council) only sets the maximum validity.
///
///   PRIVATE_KEY=0x… COUNCIL_GOV=0x<superadmin> COUNCIL_DELAY=604800 [COUNCIL_MIN_DELAY=604800] GUARDIAN=0x<superadmin> \
///   AUTHORITY=0x… BANK=0x… PROGRAM_CODES="KSA/S1-INFORMATIKA,KSB/S1-SISTEM-INFORMASI" PROGRAM_ISSUERS=0x…,0x… \
///   [FUNDERS=0x…,0x…] [COUNCIL_CAMPUS=0xD,0xE COUNCIL_REQUIRED_GOV=2 COUNCIL_REQUIRED_CAMPUS=1] \
///   forge script script/Deploy.s.sol:DeployConsortium --rpc-url $RPC_URL --broadcast
contract DeployConsortium is Script {
    struct Config {
        address[] gov;
        address[] campus;
        uint8 requiredGov;
        uint8 requiredCampus;
        uint64 delay;
        uint64 minDelay;
        address guardian;
        address authority;
        address bank;
        string[] programCodes;
        address[] programIssuers;
        address[] funders; // optional initial education-fund funders (e.g. Puslapdik); later ones via the council
    }

    struct Deployed {
        GovernanceCouncil council;
        AcademicAnchor anchor;
        DiplomaSBT sbt;
        EthereumDIDRegistry did;
        PaymentLedger payments;
        DocumentRegistry documents;
        EducationFund fund;
        FeeSchedule fees;
        ObjectionRegistry objections;
        StudentCardRegistry cards;
    }

    error ProgramsMismatch();

    function run() external returns (Deployed memory d) {
        Config memory c = configFromEnv();
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);
        d = deploy(c, vm.addr(pk));
        vm.stopBroadcast();
        _write(c, d);
    }

    function configFromEnv() public view returns (Config memory c) {
        c.gov = vm.envAddress("COUNCIL_GOV", ",");
        c.campus = vm.envOr("COUNCIL_CAMPUS", ",", new address[](0));
        c.requiredGov = uint8(vm.envOr("COUNCIL_REQUIRED_GOV", uint256(1)));
        c.requiredCampus = uint8(vm.envOr("COUNCIL_REQUIRED_CAMPUS", uint256(0)));
        c.delay = uint64(vm.envOr("COUNCIL_DELAY", uint256(7 days)));
        c.minDelay = uint64(vm.envOr("COUNCIL_MIN_DELAY", uint256(7 days)));
        c.guardian = vm.envAddress("GUARDIAN");
        c.authority = vm.envAddress("AUTHORITY");
        c.bank = vm.envAddress("BANK");
        c.programCodes = vm.envString("PROGRAM_CODES", ",");
        c.programIssuers = vm.envAddress("PROGRAM_ISSUERS", ",");
        c.funders = vm.envOr("FUNDERS", ",", new address[](0));
    }

    /// `deployer` must be the account sending these calls (the broadcaster, or the caller in a test).
    function deploy(Config memory c, address deployer) public returns (Deployed memory d) {
        if (c.programCodes.length != c.programIssuers.length) revert ProgramsMismatch();
        d.council = new GovernanceCouncil(c.gov, c.campus, c.requiredGov, c.requiredCampus, c.delay, c.minDelay);
        d.anchor = new AcademicAnchor(deployer);
        for (uint256 i; i < c.programCodes.length; i++) {
            d.anchor.registerProgram(keccak256(bytes(c.programCodes[i])), c.programIssuers[i]);
        }
        d.anchor.grantRole(d.anchor.AUTHORITY(), c.authority);
        d.anchor.grantRole(d.anchor.GUARDIAN(), c.guardian);
        d.sbt = new DiplomaSBT(deployer, d.anchor);
        d.did = new EthereumDIDRegistry();
        d.payments = new PaymentLedger(deployer, d.anchor);
        d.payments.grantRole(d.payments.BANK(), c.bank);
        d.documents = new DocumentRegistry(d.anchor); // no admin: rights come from AcademicAnchor
        d.fees = new FeeSchedule(d.anchor);
        d.objections = new ObjectionRegistry(d.anchor);
        d.fund = new EducationFund(deployer, d.anchor, d.payments); // payouts must cite a ledger receipt
        d.fund.grantRole(d.fund.BANK(), c.bank);
        d.cards = new StudentCardRegistry(deployer, d.anchor); // writes come from campus keys in the anchor
        for (uint256 i; i < c.funders.length; i++) {
            d.fund.grantRole(d.fund.FUNDER(), c.funders[i]);
        }

        // hand over: the council becomes the only admin, the deployer keeps nothing
        bytes32 admin = d.anchor.DEFAULT_ADMIN_ROLE();
        address council = address(d.council);
        d.anchor.grantRole(admin, council);
        d.anchor.renounceRole(admin, deployer);
        d.sbt.grantRole(admin, council);
        d.sbt.renounceRole(admin, deployer);
        d.payments.grantRole(admin, council);
        d.payments.renounceRole(admin, deployer);
        d.fund.grantRole(admin, council);
        d.fund.renounceRole(admin, deployer);
        d.cards.grantRole(admin, council);
        d.cards.renounceRole(admin, deployer);
    }

    function _write(Config memory c, Deployed memory d) internal {
        string memory k = "consortium";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "council", address(d.council));
        vm.serializeAddress(k, "anchor", address(d.anchor));
        vm.serializeAddress(k, "sbt", address(d.sbt));
        vm.serializeAddress(k, "did", address(d.did));
        vm.serializeAddress(k, "payments", address(d.payments));
        vm.serializeAddress(k, "documents", address(d.documents));
        vm.serializeAddress(k, "fund", address(d.fund));
        vm.serializeAddress(k, "fees", address(d.fees));
        vm.serializeAddress(k, "objections", address(d.objections));
        vm.serializeAddress(k, "cards", address(d.cards));
        vm.serializeAddress(k, "guardian", c.guardian);
        vm.serializeAddress(k, "councilGov", c.gov);
        vm.serializeAddress(k, "councilCampus", c.campus);
        vm.serializeUint(k, "councilDelay", c.delay);
        vm.serializeUint(k, "councilMinDelay", c.minDelay);
        vm.serializeString(k, "programCodes", c.programCodes);
        string memory json = vm.serializeAddress(k, "programIssuers", c.programIssuers);
        vm.createDir("deployments", true);
        vm.writeJson(json, string.concat("deployments/consortium-", vm.toString(block.chainid), ".json"));
    }
}

/// Public-chain side: a council with the same members and thresholds (by default the single superadmin), and the
/// AnchorRegistry it administers.
///
///   PRIVATE_KEY=0x… COUNCIL_GOV=… [COUNCIL_CAMPUS=…] COUNCIL_DELAY=… [COUNCIL_MIN_DELAY=…, default 7 days] ANCHORER=0x… \
///   forge script script/Deploy.s.sol:DeployPublic --rpc-url $PUBLIC_RPC_URL --broadcast
contract DeployPublic is Script {
    struct Deployed {
        GovernanceCouncil council;
        AnchorRegistry registry;
    }

    function run() external returns (Deployed memory d) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address[] memory gov = vm.envAddress("COUNCIL_GOV", ",");
        address[] memory campus = vm.envOr("COUNCIL_CAMPUS", ",", new address[](0));
        uint8 requiredGov = uint8(vm.envOr("COUNCIL_REQUIRED_GOV", uint256(1)));
        uint8 requiredCampus = uint8(vm.envOr("COUNCIL_REQUIRED_CAMPUS", uint256(0)));
        uint64 delay = uint64(vm.envOr("COUNCIL_DELAY", uint256(7 days)));
        uint64 minDelay = uint64(vm.envOr("COUNCIL_MIN_DELAY", uint256(7 days)));
        address anchorer = vm.envAddress("ANCHORER");
        vm.startBroadcast(pk);
        d = deploy(gov, campus, requiredGov, requiredCampus, delay, minDelay, anchorer);
        vm.stopBroadcast();

        string memory k = "public";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "council", address(d.council));
        string memory json = vm.serializeAddress(k, "anchorRegistry", address(d.registry));
        vm.createDir("deployments", true);
        vm.writeJson(json, string.concat("deployments/public-", vm.toString(block.chainid), ".json"));
    }

    function deploy(
        address[] memory gov,
        address[] memory campus,
        uint8 requiredGov,
        uint8 requiredCampus,
        uint64 delay,
        uint64 minDelay,
        address anchorer
    ) public returns (Deployed memory d) {
        d.council = new GovernanceCouncil(gov, campus, requiredGov, requiredCampus, delay, minDelay);
        d.registry = new AnchorRegistry(address(d.council), anchorer);
    }
}
