// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {ObjectionRegistry} from "../src/ObjectionRegistry.sol";

contract ObjectionRegistryTest is Test {
    AcademicAnchor anchor;
    ObjectionRegistry reg;
    address campus = address(0xCA);
    address otherCampus = address(0xCB);
    address pddikti = address(0xDD);
    address guardian = address(0x6A);
    address relayer = address(0x5E7);
    uint256 studentKey = 0x57D;
    address student;
    bytes32 constant PROG = keccak256("KSA/S1-INFORMATIKA");
    bytes32 constant OTHER = keccak256("KSB/S1-SISTEM-INFORMASI");
    uint32 constant SEM = 20251;
    bytes32 constant SUBJECT = keccak256("2305110001|salt");
    bytes32 constant EVIDENCE = sha256("bukti-banding.pdf");
    bytes32 constant RESPONSE = keccak256("jawaban kampus");
    bytes32 constant OUTCOME = keccak256("nilai dikoreksi menjadi A-");
    bytes32 constant ESCALATION = keccak256("mahasiswa tidak puas");
    bytes32 constant FILE_OBJECTION = keccak256(
        "FileObjection(address student,bytes32 programId,uint32 semesterId,uint8 kind,bytes32 subject,bytes32 evidenceHash,uint256 nonce)"
    );

    function setUp() public {
        student = vm.addr(studentKey);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.registerProgram(OTHER, otherCampus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        reg = new ObjectionRegistry(anchor);
    }

    function _filing(uint8 kind) internal view returns (ObjectionRegistry.Filing memory) {
        return ObjectionRegistry.Filing(student, PROG, SEM, kind, SUBJECT, EVIDENCE);
    }

    function _sign(uint256 key, ObjectionRegistry.Filing memory f, uint256 nonce) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 structHash =
            keccak256(abi.encode(FILE_OBJECTION, f.student, f.programId, f.semesterId, f.kind, f.subject, f.evidenceHash, nonce));
        return vm.sign(key, keccak256(abi.encodePacked("\x19\x01", reg.domainSeparator(), structHash)));
    }

    function _file() internal returns (uint256 id) {
        ObjectionRegistry.Filing memory f = _filing(reg.GRADE());
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, reg.nonces(student));
        vm.prank(relayer);
        id = reg.file(f, v, r, s);
    }

    function _state(uint256 id) internal view returns (ObjectionRegistry.State) {
        return reg.objection(id).state;
    }

    // ---- filing ----

    function test_studentFilesThroughARelayer() public {
        ObjectionRegistry.Filing memory f = _filing(reg.PAYMENT());
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 0);
        vm.expectEmit(true, true, true, true);
        emit ObjectionRegistry.ObjectionFiled(0, PROG, student, SEM, 2, SUBJECT, EVIDENCE);
        vm.prank(relayer);
        uint256 id = reg.file(f, v, r, s);

        assertEq(id, 0);
        ObjectionRegistry.Objection memory o = reg.objection(id);
        assertEq(o.programId, PROG);
        assertEq(o.semesterId, SEM);
        assertEq(o.kind, 2);
        assertEq(uint8(o.state), uint8(ObjectionRegistry.State.FILED));
        assertEq(o.student, student);
        assertEq(o.subject, SUBJECT);
        assertEq(o.evidenceHash, EVIDENCE);
        assertEq(o.filedAt, block.timestamp);
        assertEq(o.updatedAt, block.timestamp);

        ObjectionRegistry.Step[] memory t = reg.trail(id);
        assertEq(t.length, 1);
        assertEq(uint8(t[0].state), uint8(ObjectionRegistry.State.FILED));
        assertEq(t[0].by, student, "the filer is the student, not the relayer");
        assertEq(t[0].dataHash, EVIDENCE);

        assertEq(reg.objectionCount(), 1);
        assertEq(reg.objectionsOf(PROG).length, 1);
        assertEq(reg.objectionsBy(student)[0], id);
        assertEq(reg.nonces(student), 1);
    }

    function test_kindCodes() public view {
        assertEq(reg.GRADE(), 1);
        assertEq(reg.PAYMENT(), 2);
        assertEq(reg.FUND(), 3);
        assertEq(reg.OTHER(), 4);
    }

    function test_signatureIsSingleUse() public {
        ObjectionRegistry.Filing memory f = _filing(1);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 0);
        reg.file(f, v, r, s);
        vm.expectRevert(ObjectionRegistry.BadSignature.selector); // replay: the nonce moved on
        reg.file(f, v, r, s);

        (v, r, s) = _sign(studentKey, f, 1); // a second objection on the same subject needs a fresh signature
        assertEq(reg.file(f, v, r, s), 1);
    }

    function test_onlyTheStudentsOwnSignatureFiles() public {
        ObjectionRegistry.Filing memory f = _filing(1);
        (uint8 v, bytes32 r, bytes32 s) = _sign(0xBAD, f, 0);
        vm.expectRevert(ObjectionRegistry.BadSignature.selector); // someone else filing in the student's name
        reg.file(f, v, r, s);

        (v, r, s) = _sign(studentKey, f, 0);
        ObjectionRegistry.Filing memory tampered = f;
        tampered.evidenceHash = sha256("bukti-palsu.pdf");
        vm.expectRevert(ObjectionRegistry.BadSignature.selector); // relayer swaps the evidence
        reg.file(tampered, v, r, s);

        vm.expectRevert(ObjectionRegistry.BadSignature.selector); // malformed signature
        reg.file(f, 0, r, s);
    }

    function test_signatureBoundToChainAndContract() public {
        ObjectionRegistry.Filing memory f = _filing(1);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 0);
        ObjectionRegistry twin = new ObjectionRegistry(anchor);
        vm.expectRevert(ObjectionRegistry.BadSignature.selector);
        twin.file(f, v, r, s);

        uint256 home = block.chainid;
        vm.chainId(84532);
        vm.expectRevert(ObjectionRegistry.BadSignature.selector);
        reg.file(f, v, r, s);
        vm.chainId(home);
        reg.file(f, v, r, s);
    }

    function test_badFilingsRejected() public {
        ObjectionRegistry.Filing memory f = _filing(0);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 0);
        vm.expectRevert(ObjectionRegistry.BadKind.selector);
        reg.file(f, v, r, s);
        f.kind = 5;
        vm.expectRevert(ObjectionRegistry.BadKind.selector);
        reg.file(f, v, r, s);

        f.kind = 1;
        f.subject = bytes32(0);
        vm.expectRevert(ObjectionRegistry.ZeroValue.selector);
        reg.file(f, v, r, s);
        f.subject = SUBJECT;
        f.student = address(0);
        vm.expectRevert(ObjectionRegistry.ZeroValue.selector);
        reg.file(f, v, r, s);

        f.student = student;
        f.programId = keccak256("NOPE");
        vm.expectRevert(ObjectionRegistry.UnknownProgram.selector);
        reg.file(f, v, r, s);
    }

    function test_evidenceIsOptional() public {
        ObjectionRegistry.Filing memory f = _filing(4);
        f.evidenceHash = bytes32(0);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 0);
        uint256 id = reg.file(f, v, r, s);
        assertEq(reg.objection(id).evidenceHash, bytes32(0));
    }

    // ---- handling ----

    function test_campusRespondsThenResolves() public {
        uint256 id = _file();
        vm.warp(block.timestamp + 3 days);
        vm.expectEmit(true, true, true, true);
        emit ObjectionRegistry.ObjectionUpdated(id, ObjectionRegistry.State.RESPONDED, campus, RESPONSE);
        vm.prank(campus);
        reg.respond(id, RESPONSE);
        assertEq(uint8(_state(id)), uint8(ObjectionRegistry.State.RESPONDED));

        vm.warp(block.timestamp + 2 days);
        vm.prank(campus);
        reg.resolve(id, OUTCOME);

        ObjectionRegistry.Objection memory o = reg.objection(id);
        assertEq(uint8(o.state), uint8(ObjectionRegistry.State.RESOLVED));
        assertEq(o.updatedAt, block.timestamp);
        assertEq(o.updatedAt - o.filedAt, 5 days);

        ObjectionRegistry.Step[] memory t = reg.trail(id);
        assertEq(t.length, 3);
        assertEq(uint8(t[1].state), uint8(ObjectionRegistry.State.RESPONDED));
        assertEq(t[1].by, campus);
        assertEq(t[1].dataHash, RESPONSE);
        assertEq(t[1].at, o.filedAt + 3 days);
        assertEq(uint8(t[2].state), uint8(ObjectionRegistry.State.RESOLVED));
        assertEq(t[2].dataHash, OUTCOME);
    }

    function test_onlyTheProgramsCampusResponds() public {
        uint256 id = _file();
        vm.prank(otherCampus);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        reg.respond(id, RESPONSE);
        vm.prank(pddikti); // PDDikti escalates or resolves; it doesn't answer for the campus
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        reg.respond(id, RESPONSE);
        vm.prank(student);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        reg.respond(id, RESPONSE);
    }

    function test_respondOnlyOnceAndOnlyWhileFiled() public {
        uint256 id = _file();
        vm.startPrank(campus);
        reg.respond(id, RESPONSE);
        vm.expectRevert(ObjectionRegistry.BadState.selector);
        reg.respond(id, keccak256("jawaban kedua"));
        vm.stopPrank();

        uint256 id2 = _file();
        vm.prank(pddikti);
        reg.escalate(id2, ESCALATION);
        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.BadState.selector);
        reg.respond(id2, RESPONSE);
    }

    function test_pddiktiEscalatesAnUnansweredObjectionAndOnlyItResolvesIt() public {
        uint256 id = _file();
        vm.warp(block.timestamp + 30 days);
        vm.prank(pddikti);
        reg.escalate(id, ESCALATION);
        assertEq(uint8(_state(id)), uint8(ObjectionRegistry.State.ESCALATED));

        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector); // the campus can't close it once escalated
        reg.resolve(id, keccak256("ditutup sepihak"));
        vm.prank(pddikti);
        vm.expectRevert(ObjectionRegistry.BadState.selector); // no double escalation
        reg.escalate(id, ESCALATION);

        vm.prank(pddikti);
        reg.resolve(id, OUTCOME);
        assertEq(uint8(_state(id)), uint8(ObjectionRegistry.State.RESOLVED));
        ObjectionRegistry.Step[] memory t = reg.trail(id);
        assertEq(t.length, 3);
        assertEq(t[1].by, pddikti);
        assertEq(t[2].by, pddikti);
    }

    function test_campusMayEscalateAfterResponding() public {
        uint256 id = _file();
        vm.startPrank(campus);
        reg.respond(id, RESPONSE);
        reg.escalate(id, keccak256("butuh data Feeder"));
        vm.stopPrank();
        assertEq(uint8(_state(id)), uint8(ObjectionRegistry.State.ESCALATED));
    }

    function test_pddiktiMayResolveDirectly() public {
        uint256 id = _file();
        vm.prank(pddikti);
        reg.resolve(id, OUTCOME);
        assertEq(uint8(_state(id)), uint8(ObjectionRegistry.State.RESOLVED));
    }

    function test_outsidersCannotEscalateOrResolve() public {
        uint256 id = _file();
        address[3] memory outsiders = [otherCampus, student, address(0xBAD)];
        for (uint256 i; i < outsiders.length; i++) {
            vm.prank(outsiders[i]);
            vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
            reg.escalate(id, ESCALATION);
            vm.prank(outsiders[i]);
            vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
            reg.resolve(id, OUTCOME);
        }
    }

    function test_resolvedIsFinal() public {
        uint256 id = _file();
        vm.prank(campus);
        reg.resolve(id, OUTCOME);
        vm.startPrank(pddikti);
        vm.expectRevert(ObjectionRegistry.BadState.selector);
        reg.escalate(id, ESCALATION);
        vm.expectRevert(ObjectionRegistry.BadState.selector);
        reg.resolve(id, keccak256("lagi"));
        vm.stopPrank();
        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.BadState.selector);
        reg.respond(id, RESPONSE);
        assertEq(reg.trail(id).length, 2);
    }

    function test_handlingNeedsAHash() public {
        uint256 id = _file();
        vm.startPrank(campus);
        vm.expectRevert(ObjectionRegistry.ZeroValue.selector);
        reg.respond(id, bytes32(0));
        vm.expectRevert(ObjectionRegistry.ZeroValue.selector);
        reg.escalate(id, bytes32(0));
        vm.expectRevert(ObjectionRegistry.ZeroValue.selector);
        reg.resolve(id, bytes32(0));
        vm.stopPrank();
    }

    function test_unknownObjection() public {
        vm.expectRevert(ObjectionRegistry.UnknownObjection.selector);
        reg.objection(0);
        vm.expectRevert(ObjectionRegistry.UnknownObjection.selector);
        reg.trail(0);
        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.UnknownObjection.selector);
        reg.respond(0, RESPONSE);
    }

    function test_rotatedOutKeyLosesTheRightToRespond() public {
        uint256 id = _file();
        anchor.rotateIssuer(PROG, address(0xCC));
        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        reg.respond(id, RESPONSE);
        vm.prank(address(0xCC));
        reg.respond(id, RESPONSE);
    }

    function test_revokedAuthorityLosesItsRights() public {
        uint256 id = _file();
        anchor.revokeRole(anchor.AUTHORITY(), pddikti);
        vm.prank(pddikti);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        reg.escalate(id, ESCALATION);
    }

    function test_pausedAnchorStopsEveryWrite() public {
        uint256 id = _file();
        ObjectionRegistry.Filing memory f = _filing(1);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 1);
        vm.prank(guardian);
        anchor.pause();

        vm.expectRevert(ObjectionRegistry.AnchorPaused.selector);
        reg.file(f, v, r, s);
        vm.prank(campus);
        vm.expectRevert(ObjectionRegistry.AnchorPaused.selector);
        reg.respond(id, RESPONSE);
        vm.prank(pddikti);
        vm.expectRevert(ObjectionRegistry.AnchorPaused.selector);
        reg.escalate(id, ESCALATION);
        vm.prank(pddikti);
        vm.expectRevert(ObjectionRegistry.AnchorPaused.selector);
        reg.resolve(id, OUTCOME);

        anchor.unpause();
        reg.file(f, v, r, s); // the signature stays valid after the pause
        assertEq(reg.objectionCount(), 2);
    }

    function test_indexesPerProgramAndStudent() public {
        _file();
        ObjectionRegistry.Filing memory f = ObjectionRegistry.Filing(student, OTHER, SEM, 3, SUBJECT, bytes32(0));
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, f, 1);
        reg.file(f, v, r, s);
        assertEq(reg.objectionsOf(PROG).length, 1);
        assertEq(reg.objectionsOf(OTHER)[0], 1);
        assertEq(reg.objectionsBy(student).length, 2);
        assertEq(reg.objectionsBy(address(0xBAD)).length, 0);
    }

    function testFuzz_onlyTheSignerFiles(uint256 signerKey, bytes32 subject, uint8 kind) public {
        signerKey = bound(signerKey, 1, 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140);
        kind = uint8(bound(kind, 1, 4));
        vm.assume(subject != bytes32(0));
        ObjectionRegistry.Filing memory f = ObjectionRegistry.Filing(student, PROG, SEM, kind, subject, EVIDENCE);
        (uint8 v, bytes32 r, bytes32 s) = _sign(signerKey, f, 0);
        if (vm.addr(signerKey) != student) vm.expectRevert(ObjectionRegistry.BadSignature.selector);
        reg.file(f, v, r, s);
    }
}
