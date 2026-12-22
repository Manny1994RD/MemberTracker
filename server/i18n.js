'use strict';
// Spanish versions of the messages people can see. The app sends "X-Lang: es" when it shows Spanish.
const ES = {
  'The code can only have numbers.': 'El código solo puede tener números.',
  'The code needs 4 to 8 digits.': 'El código necesita de 4 a 8 dígitos.',
  'Too many wrong codes. Wait 15 minutes and try again.': 'Demasiados códigos incorrectos. Espera 15 minutos e intenta de nuevo.',
  'That code isn’t right.': 'Ese código no es correcto.',
  'Please enter the code.': 'Por favor, escribe el código.',
  'The leaders’ code needs 6 to 8 digits.': 'El código de los líderes necesita de 6 a 8 dígitos.',
  'The two codes must be different.': 'Los dos códigos deben ser diferentes.',
  'This needs the app code.': 'Esto necesita el código de la app.',
  'A member can’t be moved to another team here.': 'Aquí no se puede mover un miembro a otro equipo.',
  'That person is already on the list.': 'Esa persona ya está en la lista.',
  'That team doesn’t exist.': 'Ese equipo no existe.',
  'That record no longer exists.': 'Ese registro ya no existe.',
  'The request is too large.': 'La solicitud es demasiado grande.',
  'a member needs a team': 'El miembro necesita un equipo.',
  'name is required': 'El nombre es obligatorio.',
  'Something went wrong on the server.': 'Algo salió mal en el servidor.',
};
const translate = (message, lang) => (lang === 'es' && ES[message]) || message;
module.exports = { translate };
