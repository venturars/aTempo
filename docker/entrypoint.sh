#!/bin/sh
# Compose crea los volúmenes de dependencias vacíos y de root.
# El primer arranque los deja del usuario node y ejecuta el comando con ese usuario.
# Los siguientes no recorren de nuevo los ficheros: solo cambian el dueño si la raíz no es de node.
# Así cualquier copia del repositorio puede instalar sin un chown manual.

set -eu

# La imagen lleva una copia de docker/dependency-folders.txt: una carpeta por línea.
dependency_folders=/usr/local/share/atempo/dependency-folders.txt

# Deja la carpeta del usuario node. Si no existe en este contenedor, no hace nada.
# Si la raíz ya es de node, no recorre su contenido: un volumen nuevo es de root.
give_folder_to_node() {
  if [ -d "$1" ]; then
    if [ "$(stat -c %U "$1")" != "node" ]; then
      chown -R node:node "$1"
    fi
    chmod 755 "$1"
  fi
}

if [ "$(id -u)" -eq 0 ]; then
  while IFS= read -r folder; do
    # Una carpeta de otro servicio puede existir en el checkout sin tener un volumen montado aquí.
    if mountpoint -q "$folder"; then
      give_folder_to_node "$folder"
    fi
  done < "$dependency_folders"
  # Guarda datos, no dependencias: no está en la lista.
  give_folder_to_node /var/lib/atempo
  # setpriv no cambia HOME: sin esto, APM usa /root y rechaza su lock.
  export HOME=/home/node
  export USER=node
  export LOGNAME=node
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

exec "$@"
