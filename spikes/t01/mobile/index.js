import { registerRootComponent } from 'expo';
import React from 'react';
import { Text, View, StyleSheet } from 'react-native';

function App() {
  return (
    <View style={styles.base}>
      <Text accessibilityRole="header" style={styles.title}>Kanghan POS</Text>
      <Text style={styles.copy}>ຮຸ່ນກວດສອບ · รุ่นทดสอบ · T01 compatibility</Text>
      <Text style={styles.copy}>No orders or payments in this build.</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  base: { flex: 1, padding: 28, justifyContent: 'center', backgroundColor: '#101010' },
  title: { color: '#fff', fontSize: 34, fontWeight: '700', marginBottom: 12 },
  copy: { color: '#ddd', fontSize: 16, marginBottom: 8 },
});
registerRootComponent(App);
