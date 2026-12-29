/**
 * Shared approval error for the Universal Capability Layer and internal skills.
 */
export class ApprovalRequiredError extends Error {
  constructor(message = "This capability step has side effects and requires Owner & user approval.") {
    super(message);
    this.name = "ApprovalRequiredError";
  }
}
