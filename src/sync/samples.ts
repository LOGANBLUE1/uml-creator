import { emptyProject, newId, type Project } from '../model/types'

const FILES: Record<string, string> = {
  'Car.java': `import java.util.ArrayList;
import java.util.List;

public class Car extends Vehicle {
    private final Engine engine = new Engine(120);
    private List<Wheel> wheels = new ArrayList<>();
    private Driver driver;

    public Car(Driver driver) {
        this.driver = driver;
    }

    @Override
    public void move(int distance) {
        engine.start();
    }

    public Receipt refuel(int litres) {
        return new Receipt(litres, Fuel.PETROL);
    }
}
`,
  'Vehicle.java': `public abstract class Vehicle implements Movable {
    protected static int count = 0;
    protected String plate;

    public String getPlate() {
        return plate;
    }

    public abstract void move(int distance);
}
`,
  'Movable.java': `public interface Movable {
    void move(int distance);
}
`,
  'Engine.java': `public class Engine {
    private final int power;
    private boolean running;

    public Engine(int power) {
        this.power = power;
    }

    public void start() {
        running = true;
    }
}
`,
  'Wheel.java': `public class Wheel {
    private double size;
}
`,
  'Driver.java': `public class Driver {
    private String name;
    private Car favourite;
}
`,
  'Fuel.java': `public enum Fuel {
    PETROL,
    DIESEL,
    ELECTRIC
}
`,
  'Receipt.java': `public record Receipt(int litres, Fuel fuel) {
}
`,
}

export function sampleProject(): Project {
  return {
    ...emptyProject(),
    files: Object.entries(FILES).map(([name, text]) => ({ id: newId('f'), name, text, attached: true })),
  }
}
