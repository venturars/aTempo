export type PersonRecord = {
  id: string
  identification_document: string
  email: string
  first_name: string
  last_name: string
  birth_date: string | null
  phone: string | null
}

export type NewPerson = Omit<PersonRecord, 'id'>

/** Campos que cambia un PATCH. Lo que no viene se queda como está. */
export type PersonChanges = Partial<NewPerson>

/**
 * Contrato de acceso a las personas. Lo implementan las clases de
 * src/postgres/person/. Los fallos se lanzan como errores de @atempo/errors.
 */
export abstract class PersonRepository {
  abstract retrieveAllPersons(): Promise<PersonRecord[]>
  abstract retrievePersonById(id: string): Promise<PersonRecord | null>
  abstract addPerson(person: NewPerson): Promise<PersonRecord>
  abstract modifyPerson(
    id: string,
    changes: PersonChanges,
  ): Promise<PersonRecord>
  abstract removePerson(id: string): Promise<void>
}
