// Sandbox: suppression de require; wrapper d'invocation
const invoke = (ch, ...args) => (window.electron && window.electron.invoke)
    ? window.electron.invoke(ch, ...args)
    : Promise.reject(new Error('API IPC indisponible'));

let editingUserId = null;
let users = [];
let rondeTypes = [];

function formatUserDisplay(prenom, nom) {
    const prenomMaj = prenom ? prenom.charAt(0).toUpperCase() + prenom.slice(1).toLowerCase() : '';
    const nomMaj = nom ? nom.toUpperCase() : '';
    return `${prenomMaj} ${nomMaj}`.trim();
}

async function refreshRondeTypes() {
    const res = await invoke('get-ronde-types');
    rondeTypes = res.success ? res.types : [];
    renderRondeTypesCheckboxes();
}

// Correction : l'admin a toujours accès à tous les types de ronde (ronde_types = ['*'])
function renderRondeTypesCheckboxes(selectedIds = [], forceAdmin = false) {
    const container = document.getElementById('ronde-types-checkboxes');
    container.innerHTML = '';
    // Si admin, on ne coche que "Tous" et on désactive le reste
    if (forceAdmin) {
        document.getElementById('ronde-all').checked = true;
        disableRondeTypesCheckboxes(true);
        return;
    }
    rondeTypes.forEach(type => {
        const cb = document.createElement('label');
        cb.innerHTML = `<input type="checkbox" class="ronde-type-cb" value="${type.id}"> ${type.nom}`;
        container.appendChild(cb);
    });
    // Sélectionne les cases si besoin
    if (selectedIds && selectedIds.length) {
        container.querySelectorAll('input[type=checkbox]').forEach(cb => {
            if (selectedIds.includes(Number(cb.value))) cb.checked = true;
        });
    }
    // Désactive si "Tous les types" est coché
    document.getElementById('ronde-all').checked
        ? disableRondeTypesCheckboxes(true)
        : disableRondeTypesCheckboxes(false);
}

// Recherche dynamique des types de ronde
document.getElementById('ronde-type-search').addEventListener('input', function() {
    const search = this.value.trim().toLowerCase();
    document.querySelectorAll('.ronde-type-cb').forEach(cb => {
        const label = cb.parentElement;
        if (!search || label.textContent.toLowerCase().includes(search)) {
            label.style.display = '';
        } else {
            label.style.display = 'none';
        }
    });
});

function disableRondeTypesCheckboxes(disabled) {
    document.querySelectorAll('.ronde-type-cb').forEach(cb => cb.disabled = disabled);
}

async function refreshUsers() {
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const res = await invoke('get-users', currentUser);
    if (res.success) {
        users = res.users;
        renderUsersTable();
    } else {
        document.getElementById('form-message').textContent = res.error || "Erreur lors du chargement des utilisateurs.";
    }
}

function renderUsersTable() {
    const tbody = document.getElementById('users-tbody');
    tbody.innerHTML = '';
    users.forEach(user => {
        let rondeAccess = 'Tous';
        if (user.ronde_types && Array.isArray(user.ronde_types) && user.ronde_types.length > 0) {
            if (user.ronde_types.includes('*')) {
                rondeAccess = 'Tous';
            } else {
                rondeAccess = rondeTypes
                    .filter(rt => user.ronde_types.includes(rt.id))
                    .map(rt => rt.nom)
                    .join(', ');
            }
        }
        const tr = document.createElement('tr');
        // Afficher "Opérateur" au lieu de "user", garder "admin" tel quel
        const roleDisplay = user.role ? (user.role.toLowerCase() === 'user' ? 'Opérateur' : user.role) : '';
        tr.innerHTML = `
            <td>${formatUserDisplay(user.prenom, user.nom)}</td>
            <td>${user.prenom ? user.prenom.charAt(0).toUpperCase() + user.prenom.slice(1).toLowerCase() : ''}</td>
            <td>${user.email}</td>
            <td>${roleDisplay}</td>
            <td>${rondeAccess}</td>
            <td>${user.actif ? 'Oui' : 'Non'}</td>
            <td>
                <button class="btn-edit" data-id="${user.id}" title="Modifier"><i class="fas fa-edit"></i></button>
                <button class="btn-delete" data-id="${user.id}" title="Supprimer"><i class="fas fa-trash"></i></button>
            </td>
        `;
        tbody.appendChild(tr);
    });
    document.querySelectorAll('.btn-edit').forEach(btn => {
        btn.onclick = () => editUser(btn.dataset.id);
    });
    document.querySelectorAll('.btn-delete').forEach(btn => {
        btn.onclick = () => deleteUser(btn.dataset.id);
    });
}

// Affichage unique du formulaire (pas de doublon, pas de popup)
// Ajout/édition : affiche le formulaire, sinon cache-le

const usersFormSection = document.getElementById('users-form-section');
const btnAddUser = document.getElementById('btn-add-user');
const btnCancel = document.getElementById('btn-cancel');

btnAddUser.onclick = () => {
    resetForm();
    usersFormSection.style.display = '';
};
btnCancel.onclick = () => {
    usersFormSection.style.display = 'none';
    resetForm();
};

function editUser(id) {
    usersFormSection.style.display = '';
    const user = users.find(u => u.id == id);
    if (!user) return;
    editingUserId = id;
    document.getElementById('form-title').textContent = "Modifier l'utilisateur";
    document.getElementById('user-id').value = user.id;
    document.getElementById('user-nom').value = user.nom;
    document.getElementById('user-prenom').value = user.prenom;
    document.getElementById('user-email').value = user.email;
    document.getElementById('user-role').value = user.role;
    document.getElementById('user-password').value = '';
    document.getElementById('user-password').required = false;
    document.getElementById('btn-cancel').style.display = '';
    document.getElementById('form-message').textContent = '';
    // Si admin, coche "Tous" et désactive le reste
    if (user.role === 'admin') {
        document.getElementById('ronde-all').checked = true;
        renderRondeTypesCheckboxes([], true);
    } else if (user.ronde_types && (user.ronde_types.includes('*') || user.ronde_types.length === 0)) {
        document.getElementById('ronde-all').checked = true;
        renderRondeTypesCheckboxes();
    } else {
        document.getElementById('ronde-all').checked = false;
        renderRondeTypesCheckboxes(user.ronde_types);
    }
}

function resetForm() {
    editingUserId = null;
    document.getElementById('form-title').textContent = "Ajouter un utilisateur";
    document.getElementById('user-form').reset();
    document.getElementById('user-id').value = '';
    document.getElementById('user-password').required = true;
    document.getElementById('form-message').textContent = '';
    document.getElementById('ronde-all').checked = true;
    disableRondeTypesCheckboxes(true);
    renderRondeTypesCheckboxes();
}

// Au chargement, affiche la liste et cache le formulaire
window.addEventListener('DOMContentLoaded', async () => {
    await refreshRondeTypes();
    await refreshUsers();
    usersFormSection.style.display = 'none';
});

document.getElementById('ronde-all').onchange = function() {
    disableRondeTypesCheckboxes(this.checked);
};

// Pour l'admin, coche "tous" et désactive les cases (affichage)
document.getElementById('user-role').onchange = function() {
    if (this.value === 'admin') {
        document.getElementById('ronde-all').checked = true;
        disableRondeTypesCheckboxes(true);
    } else {
        disableRondeTypesCheckboxes(document.getElementById('ronde-all').checked);
    }
};

document.getElementById('user-form').onsubmit = async (e) => {
    e.preventDefault();
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const id = document.getElementById('user-id').value;
    const nom = document.getElementById('user-nom').value.trim();
    const prenom = document.getElementById('user-prenom').value.trim();
    const email = document.getElementById('user-email').value.trim().toLowerCase();
    const role = document.getElementById('user-role').value;
    const password = document.getElementById('user-password').value;

    let ronde_types = [];
    if (role === 'admin' || document.getElementById('ronde-all').checked) {
        ronde_types = ['*'];
    } else {
        document.querySelectorAll('.ronde-type-cb:checked').forEach(cb => {
            const val = cb.value;
            if (val === '*') {
                ronde_types.push('*');
            } else {
                const idNum = Number(val);
                if (!isNaN(idNum)) ronde_types.push(idNum);
            }
        });
        if (ronde_types.length === 0) {
            document.getElementById('form-message').textContent = "Sélectionnez au moins un type de ronde ou cochez 'Tous'.";
            return;
        }
    }

    if (!nom || !prenom || !email || !role || (!id && !password)) {
        document.getElementById('form-message').textContent = "Tous les champs sont obligatoires.";
        return;
    }

    let userData = { id, nom, prenom, email, role, actif: true, ronde_types };
    if (password) userData.password_hash = password;

    let res;
    if (id) {
    res = await invoke('update-user', currentUser, userData);
    } else {
    res = await invoke('add-user', currentUser, userData);
    }
    if (res.success) {
        resetForm();
        refreshUsers();
        usersFormSection.style.display = 'none';
    } else {
        document.getElementById('form-message').textContent = res.error || "Erreur lors de l'enregistrement.";
    }
};

document.getElementById('ronde-all').onchange = function() {
    disableRondeTypesCheckboxes(this.checked);
};

async function deleteUser(id) {
    // Confirmation explicite
    if (!confirm("Voulez-vous vraiment supprimer cet utilisateur ? Cette action est irréversible.")) return;
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const res = await invoke('delete-user', currentUser, id);
    if (res.success) {
        refreshUsers();
    } else {
        alert(res.error || "Erreur lors de la suppression.");
        document.getElementById('form-message').textContent = res.error || "Erreur lors de la suppression.";
    }
}

// Récupère et affiche la liste des utilisateurs depuis la BDD (sans username)
async function chargerListeUtilisateurs() {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    const res = await invoke('get-users', user);
    if (res.success && Array.isArray(res.users)) {
        afficherListeUtilisateurs(res.users);
    } else {
        document.getElementById('liste-utilisateurs').innerHTML = "<div style='color:red'>Aucun utilisateur trouvé.</div>";
    }
}

function afficherListeUtilisateurs(users) {
    if (!users.length) {
        document.getElementById('liste-utilisateurs').innerHTML = "<div style='color:#888'>Aucun utilisateur existant.</div>";
        return;
    }
    let html = `<table class="users-table">
        <thead>
            <tr>
                <th>Nom</th>
                <th>Prénom</th>
                <th>Email</th>
                <th>Rôle</th>
                <th>Types de ronde</th>
                <th>Actif</th>
                <th>Actions</th>
            </tr>
        </thead>
        <tbody>`;
    for (const u of users) {
        html += `<tr>
            <td>${u.nom || ''}</td>
            <td>${u.prenom || ''}</td>
            <td>${u.email || ''}</td>
            <td>${u.role || ''}</td>
            <td>${Array.isArray(u.ronde_types) ? u.ronde_types.join(', ') : ''}</td>
            <td>${u.actif ? 'Oui' : 'Non'}</td>
            <td>
                <button class="btn-edit" data-id="${u.id}"><i class="fas fa-edit"></i></button>
                <button class="btn-delete" data-id="${u.id}"><i class="fas fa-trash"></i></button>
            </td>
        </tr>`;
    }
    html += `</tbody></table>`;
    document.getElementById('liste-utilisateurs').innerHTML = html;
}

// (async function init() {
//     await refreshRondeTypes();
//     await refreshUsers();
//     usersFormSection.style.display = 'none';
// })();
