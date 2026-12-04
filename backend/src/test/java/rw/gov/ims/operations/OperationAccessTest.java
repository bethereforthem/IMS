package rw.gov.ims.operations;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import rw.gov.ims.operations.OperationAccess.ObjView;
import rw.gov.ims.operations.OperationAccess.OpView;
import rw.gov.ims.operations.OpsLifecycle.Action;
import rw.gov.ims.operations.OpsLifecycle.Status;
import rw.gov.ims.security.AuthPayload;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class OperationAccessTest {

    private static AuthPayload user(String role, String institution, String clearance) {
        return new AuthPayload(UUID.randomUUID(), "B-1", "Test User", institution, role, clearance,
                UUID.randomUUID(), null, true);
    }

    private static OpView op(Status status, String lead, List<String> partners, String classification,
                             UUID commander, UUID submittedBy) {
        return new OpView(UUID.randomUUID(), status, lead, partners, classification, commander, submittedBy);
    }

    private static OpView draft() {
        return op(Status.DRAFT, "RNP", List.of("RIB"), "CONFIDENTIAL", null, null);
    }

    private final AuthPayload rnpCommander = user("RNP_COMMANDER", "RNP", "SECRET");
    private final AuthPayload rnpPatrol = user("RNP_PATROL", "RNP", "CONFIDENTIAL");
    private final AuthPayload ribInvestigator = user("RIB_INVESTIGATOR", "RIB", "SECRET");
    private final AuthPayload rdfCommander = user("RDF_COMMANDER", "RDF", "TOP_SECRET");

    @Nested
    class SeeingAnOperation {

        @Test
        void leadAndParticipatingInstitutionsSeeIt() {
            assertThat(OperationAccess.canSee(rnpCommander, draft())).isTrue();
            assertThat(OperationAccess.canSee(ribInvestigator, draft())).isTrue();
        }

        @Test
        void anInstitutionNotInTheOperationDoesNotEvenWithTopSecret() {
            assertThat(OperationAccess.canSee(rdfCommander, draft())).isFalse();
        }

        @Test
        void clearanceBelowTheClassificationHidesIt() {
            OpView secret = op(Status.DRAFT, "RNP", List.of(), "SECRET", null, null);
            assertThat(OperationAccess.canSee(rnpPatrol, secret)).isFalse();
            assertThat(OperationAccess.canSee(rnpCommander, secret)).isTrue();
        }

        @Test
        void aRoleWithoutOpsReadSeesNothing() {
            AuthPayload admin = user("SYSTEM_ADMIN", "RNP", "TOP_SECRET");
            assertThat(OperationAccess.canSee(admin, draft())).isFalse();
        }
    }

    @Nested
    class EditingTheOperation {

        @Test
        void readOnlyRolesCannotEdit() {
            assertThat(OperationAccess.canEditContent(rnpPatrol, draft())).isFalse();
        }

        @Test
        void participatingPlannersEditContentButNotTheOperationItself() {
            assertThat(OperationAccess.canEditContent(ribInvestigator, draft())).isTrue();
            assertThat(OperationAccess.canEditOperation(ribInvestigator, draft())).isFalse();
            assertThat(OperationAccess.canEditOperation(rnpCommander, draft())).isTrue();
        }

        @Test
        void submittedAndFinishedPlansAreLocked() {
            for (Status s : List.of(Status.SUBMITTED, Status.COMPLETED, Status.ARCHIVED)) {
                OpView o = op(s, "RNP", List.of(), "CONFIDENTIAL", null, null);
                assertThat(OperationAccess.canEditContent(rnpCommander, o)).as(s.name()).isFalse();
            }
        }

        @Test
        void approvedAndActivePlansAreEditableAsAmendments() {
            for (Status s : List.of(Status.APPROVED, Status.ACTIVE)) {
                OpView o = op(s, "RNP", List.of(), "CONFIDENTIAL", null, null);
                assertThat(OperationAccess.canEditContent(rnpCommander, o)).as(s.name()).isTrue();
                assertThat(OpsLifecycle.editMode(s)).isEqualTo(OpsLifecycle.EditMode.AMENDMENT);
            }
        }

        @Test
        void nobodyClassifiesAboveTheirOwnClearance() {
            assertThat(OperationAccess.canClassifyAs(rnpCommander, "SECRET")).isTrue();
            assertThat(OperationAccess.canClassifyAs(rnpCommander, "TOP_SECRET")).isFalse();
            assertThat(OperationAccess.canClassifyAs(rnpCommander, "MADE_UP")).isFalse();
        }
    }

    @Nested
    class Lifecycle {

        @Test
        void onlyTheLeadInstitutionSubmits() {
            assertThat(OperationAccess.canPerform(rnpCommander, draft(), Action.SUBMIT, false)).isTrue();
            assertThat(OperationAccess.canPerform(ribInvestigator, draft(), Action.SUBMIT, false)).isFalse();
        }

        @Test
        void theSubmitterCannotApproveTheirOwnPlan() {
            OpView submitted = op(Status.SUBMITTED, "RNP", List.of(), "CONFIDENTIAL", null, rnpCommander.userId());
            assertThat(OperationAccess.canPerform(rnpCommander, submitted, Action.APPROVE, false)).isFalse();
            assertThat(OperationAccess.canPerform(rnpCommander, submitted, Action.APPROVE, true)).isTrue();
        }

        @Test
        void anotherCommanderApproves() {
            AuthPayload other = user("RNP_COMMANDER", "RNP", "SECRET");
            OpView submitted = op(Status.SUBMITTED, "RNP", List.of(), "CONFIDENTIAL", null, rnpCommander.userId());
            assertThat(OperationAccess.canPerform(other, submitted, Action.APPROVE, false)).isTrue();
        }

        @Test
        void aPlannerWithoutOpsApproveCannotApprove() {
            AuthPayload detective = user("RNP_DETECTIVE", "RNP", "SECRET");
            OpView submitted = op(Status.SUBMITTED, "RNP", List.of(), "CONFIDENTIAL", null, rnpCommander.userId());
            assertThat(OperationAccess.canPerform(detective, submitted, Action.APPROVE, false)).isFalse();
        }

        @Test
        void theNamedCommanderMayActivateWithoutOpsApprove() {
            AuthPayload detective = user("RNP_DETECTIVE", "RNP", "SECRET");
            OpView approved = op(Status.APPROVED, "RNP", List.of(), "CONFIDENTIAL", detective.userId(), null);
            assertThat(OperationAccess.canPerform(detective, approved, Action.ACTIVATE, false)).isTrue();
        }

        @Test
        void actionsOutOfOrderAreRefused() {
            assertThat(OperationAccess.canPerform(rnpCommander, draft(), Action.APPROVE, true)).isFalse();
            assertThat(OperationAccess.canPerform(rnpCommander, draft(), Action.ACTIVATE, true)).isFalse();
        }

        @Test
        void allowedActionsForTheLeadPlannerOnADraft() {
            assertThat(OperationAccess.allowedActions(rnpCommander, draft(), false))
                    .containsExactlyInAnyOrder(Action.SUBMIT, Action.ARCHIVE);
        }
    }

    @Nested
    class Objects {

        @Test
        void anObjectWithNoReleaseListIsSharedWithTheWholeOperation() {
            ObjView rnpObject = new ObjView("RNP", null, "CONFIDENTIAL");
            assertThat(OperationAccess.canSeeObject(ribInvestigator, draft(), rnpObject)).isTrue();
        }

        @Test
        void aRestrictedObjectIsHiddenFromInstitutionsNotOnItsList() {
            // Joint operation; NISS releases a source location to nobody else.
            OpView joint = op(Status.DRAFT, "RNP", List.of("NISS", "RIB"), "CONFIDENTIAL", null, null);
            ObjView nissOnly = new ObjView("NISS", List.of(), "CONFIDENTIAL");
            AuthPayload nissOfficer = user("NISS_OFFICER", "NISS", "TOP_SECRET");
            assertThat(OperationAccess.canSeeObject(nissOfficer, joint, nissOnly)).isTrue();
            assertThat(OperationAccess.canSeeObject(ribInvestigator, joint, nissOnly)).isFalse();
            // Leading the operation does not override another institution's release decision.
            assertThat(OperationAccess.canSeeObject(rnpCommander, joint, nissOnly)).isFalse();
        }

        @Test
        void objectClassificationIsCheckedSeparatelyFromTheOperation() {
            ObjView secret = new ObjView("RNP", null, "SECRET");
            assertThat(OperationAccess.canSeeObject(rnpPatrol, draft(), secret)).isFalse();
            assertThat(OperationAccess.canSeeObject(rnpCommander, draft(), secret)).isTrue();
        }

        @Test
        void participantsEditOnlyTheirOwnObjectsButTheLeadEditsAllItCanSee() {
            ObjView ribObject = new ObjView("RIB", null, "CONFIDENTIAL");
            ObjView rnpObject = new ObjView("RNP", null, "CONFIDENTIAL");
            assertThat(OperationAccess.canEditObject(ribInvestigator, draft(), ribObject)).isTrue();
            assertThat(OperationAccess.canEditObject(ribInvestigator, draft(), rnpObject)).isFalse();
            assertThat(OperationAccess.canEditObject(rnpCommander, draft(), ribObject)).isTrue();
        }
    }
}
