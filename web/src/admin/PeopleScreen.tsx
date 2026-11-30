import { useState } from 'react'
import { ListPages, usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import { useAdminStore, type Person } from './adminStore'
import { PersonForm } from './PersonForm'
import { DeleteConfirmation } from './DeleteConfirmation'
import { PageHeading, PersonState, pageRange, personRole } from './adminUi'

export function PeopleScreen(): React.JSX.Element {
  const people = useAdminStore((state) => state.people)
  const organization = useAdminStore((state) => state.organization)
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Person | null>(null)
  const [deleting, setDeleting] = useState<Person | null>(null)
  const { courses, currentPersonId, deletePerson } = useAdminStore()
  const members = people.filter((person) => person.organizationId === organization.id)

  return (
    <>
      <PageHeading title="Personas" description="El equipo y los alumnos de tu organización.">
        {!creating && !editing ? (
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              setNotice('')
              setCreating(true)
            }}
          >
            Invitar persona
          </button>
        ) : null}
      </PageHeading>
      {creating ? (
        <PersonForm
          onCancel={() => setCreating(false)}
          onSaved={(name) => {
            setCreating(false)
            setNotice(`Invitación preparada para ${name}. Queda pendiente de activación.`)
          }}
        />
      ) : null}
      {editing ? (
        <PersonForm
          key={editing.id}
          person={editing}
          onCancel={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null)
            setNotice(`Datos de ${name} actualizados.`)
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteConfirmation
          title="Eliminar persona"
          description={
            deleting.roles.includes('student')
              ? `Se eliminará a ${deleting.name} y su matrícula en ${courses.filter((course) => course.organizationId === organization.id && course.studentIds.includes(deleting.id)).length} cursos. Las sesiones y los demás alumnos se conservarán.`
              : `Se eliminará a ${deleting.name}. Si tiene cursos asignados, tendrás que reasignarlos antes.`
          }
          onConfirm={() => deletePerson(deleting.id)}
          onCancel={() => setDeleting(null)}
          onDeleted={() => {
            if (editing?.id === deleting.id) setEditing(null)
            setDeleting(null)
            setNotice('Persona eliminada.')
          }}
        />
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {/* Oculta y no desmontada: así conserva la página en la que estabas al editar o invitar. */}
      <PeopleTable
        hidden={creating || editing !== null}
        people={members}
        currentPersonId={currentPersonId}
        onEdit={(person) => {
          setCreating(false)
          setEditing(person)
          setNotice('')
        }}
        onDelete={setDeleting}
      />
    </>
  )
}

export function PeopleTable({
  hidden = false,
  people,
  currentPersonId,
  onEdit,
  onDelete
}: {
  hidden?: boolean
  people: Person[]
  currentPersonId: string | null
  onEdit: (person: Person) => void
  onDelete: (person: Person) => void
}): React.JSX.Element {
  const pages = usePagination(people, pageSize)
  return (
    <div className="panel-card min-w-0 overflow-hidden rounded-box" hidden={hidden}>
      <div className="overflow-x-auto">
        <table className="table panel-table">
          <caption className="sr-only">Personas de la organización</caption>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Documento</th>
              <th>Correo</th>
              <th>Rol</th>
              <th>Estado</th>
              <th>
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pages.items.map((person) => (
              <tr key={person.id}>
                <td>
                  <span className="font-medium">{person.name}</span>
                  {person.id === currentPersonId ? (
                    <span className="mt-1 block max-w-40 whitespace-normal text-xs text-base-content/60">
                      No puedes eliminar tu propia cuenta.
                    </span>
                  ) : null}
                </td>
                <td>{person.identificationDocument}</td>
                <td>{person.email}</td>
                <td>{personRole(person)}</td>
                <td>
                  <PersonState person={person} />
                </td>
                <td>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Editar ${person.name}`}
                      onClick={() => onEdit(person)}
                    >
                      Editar
                    </button>
                    {person.id !== currentPersonId ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-error"
                        aria-label={`Eliminar ${person.name}`}
                        onClick={() => onDelete(person)}
                      >
                        Eliminar
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListPages
        pages={pages}
        range={pageRange(pages, 'personas')}
        labels={{ navigation: 'Páginas de personas' }}
        className="border-t border-base-content/4 px-5 py-3"
      />
    </div>
  )
}
