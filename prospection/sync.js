import { firebaseConfig } from './firebase-config.js';

export async function connectSynchronization(callbacks) {
  if (!firebaseConfig) return;

  const [appSdk, authSdk, firestoreSdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js')
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const database = firestoreSdk.getFirestore(app);
  let stopUpdates = () => {};

  function watch(user) {
    stopUpdates();
    if (!user) {
      callbacks.local();
      return;
    }
    const document = firestoreSdk.doc(database, 'obmWorkspaces', user.uid);
    callbacks.loading(user.email);
    stopUpdates = firestoreSdk.onSnapshot(document, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
      const saved = snapshot.data();
      callbacks.remote(saved ? JSON.parse(saved.backup) : [], saved?.revision ?? 0);
    }, callbacks.error);
  }

  authSdk.onAuthStateChanged(auth, watch, callbacks.error);
  return {
    signIn: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    signOut: () => authSdk.signOut(auth),
    async write(records, expectedRevision) {
      if (!auth.currentUser) throw Error('Reconnecte-toi à ton compte Google.');
      const backup = JSON.stringify(records);
      if (new TextEncoder().encode(backup).length > 850000) {
        throw Error('Le carnet dépasse la capacité de stockage en ligne.');
      }
      const document = firestoreSdk.doc(database, 'obmWorkspaces', auth.currentUser.uid);
      await firestoreSdk.runTransaction(database, async transaction => {
        const snapshot = await transaction.get(document);
        const current = snapshot.data()?.revision ?? 0;
        if (current !== expectedRevision) {
          throw Error('Le carnet a changé sur un autre appareil. Vérifie la dernière version, puis réessaie.');
        }
        transaction.set(document, { backup, revision: current + 1 });
      });
      return expectedRevision + 1;
    }
  };
}
