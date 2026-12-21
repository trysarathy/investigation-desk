/**
 * v1/email-access: the fictional sample company inside the live app (organisations with data_mode 'sample_company').
 * Pure constants, shared by the server and the screens. The label appears on every screen of a sample company.
 */
export const SAMPLE_COMPANY_MODE = "sample_company" as const;
export const SAMPLE_COMPANY_LABEL = "Sample · fictional data" as const;
export const SAMPLE_COMPANY_NAME = "Kestrelbay Pte. Ltd. (fictional)" as const;
/** The note an invited person sees when they land in the sample company. `liveName` is the live organisation's name. */
export const sampleLandingNote = (liveName: string) => `You're viewing sample data. Switch to ${liveName} for the live workspace.`;
