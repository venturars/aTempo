type JustificationContent = {
  content_type: string
  body: Uint8Array
}

export type JustificationStorage = {
  submitJustification(input: {
    justification: JustificationContent & { document_id: string }
  }): Promise<unknown>
  retrieveJustification(input: {
    id: string
  }): Promise<{ justification: JustificationContent | null }>
}
