import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyBB5KQWOj6L5Gof657BtEzd0qLEXiXJbbE',
  authDomain: 'elite-services-hub-60f68.firebaseapp.com',
  databaseURL: 'https://elite-services-hub-60f68-default-rtdb.firebaseio.com',
  projectId: 'elite-services-hub-60f68',
  storageBucket: 'elite-services-hub-60f68.firebasestorage.app',
  messagingSenderId: '95918145492',
  appId: '1:95918145492:web:7b7b0dc599f87c3278e041',
  measurementId: 'G-7YDW28LYYW',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
